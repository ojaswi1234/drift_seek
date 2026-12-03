import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import dbConnect from '@/lib/db_connect';
import WebServer from '@/lib/models/WebServer';
import MonitorMetric from '@/lib/models/MonitorMetric';
import { objectIdSchema } from '@/lib/validation/schemas';
import { applyRateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

export interface TelemetryPoint {
  timestamp: string;
  latencyMs: number;
  ttfbMs: number;
  resolveMs: number;
  connectMs: number;
  tlsMs: number;
  transferMs: number;
  httpStatusCode: number;
  status: 'up' | 'down';
  mode: string;
  source: string;
  cacheStatus: string;
}

async function fetchPrometheusRangeSeries(
  promql: string,
  startSec: number,
  endSec: number,
  stepSec: number
): Promise<Array<[number, number]>> {
  const promUrl = (process.env.PROMETHEUS_URL || '').trim();
  if (!promUrl) return [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3500);
  try {
    const endpoint =
      `${promUrl.replace(/\/+$/, '')}/api/v1/query_range` +
      `?query=${encodeURIComponent(promql)}` +
      `&start=${startSec}&end=${endSec}&step=${stepSec}`;
    const res = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return [];
    const data = await res.json();
    const values = data?.data?.result?.[0]?.values;
    if (!Array.isArray(values)) return [];
    return values
      .map((pair: unknown) => {
        if (!Array.isArray(pair) || pair.length < 2) return null;
        const ts = Number(pair[0]);
        const v = Number(pair[1]);
        if (!Number.isFinite(ts) || !Number.isFinite(v)) return null;
        return [ts, v] as [number, number];
      })
      .filter((x: [number, number] | null): x is [number, number] => x !== null);
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const rl = await applyRateLimit(req, {
      windowMs: 60_000,
      maxRequests: 60,
      keyPrefix: 'rl:mon:telemetry',
      identifier: session.user.email,
    });
    if (rl.response) return rl.response;

    const { id } = await params;
    const idCheck = objectIdSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json({ message: 'Invalid monitor ID' }, { status: 400 });
    }

    const limitParam = Number(req.nextUrl.searchParams.get('limit') || '60');
    const limit = Number.isFinite(limitParam) ? Math.min(200, Math.max(10, Math.round(limitParam))) : 60;

    await dbConnect();

    const server = await WebServer.findOne({ _id: idCheck.data, ownerEmail: session.user.email })
      .select('url')
      .lean<{ url: string }>();
    if (!server) {
      return NextResponse.json({ message: 'Monitor not found' }, { status: 404 });
    }

    const docs = await MonitorMetric.find({ monitorId: idCheck.data })
      .sort({ timestamp: -1 })
      .limit(limit)
      .lean();

    let series: TelemetryPoint[] = [...docs].reverse().map((d) => ({
      timestamp: new Date(d.timestamp).toISOString(),
      latencyMs: Number(d.latencyMs || 0),
      ttfbMs: Number(d.ttfbMs || d.latencyMs || 0),
      resolveMs: Number(d.resolveMs || 0),
      connectMs: Number(d.connectMs || 0),
      tlsMs: Number(d.tlsMs || 0),
      transferMs: Number(d.transferMs || 0),
      httpStatusCode: Number(d.httpStatusCode || 0),
      status: d.status === 'down' ? 'down' : 'up',
      mode: String(d.mode || 'baseline'),
      source: String(d.source || 'direct'),
      cacheStatus: String(d.cacheStatus || 'NONE'),
    }));

    // Optional Prometheus enrichment if MongoDB history is sparse and PROMETHEUS_URL is configured
    let sourceLabel = series.some((s) => s.source === 'blackbox')
      ? 'blackbox + mongodb'
      : series.length > 0
        ? 'mongodb-history'
        : 'none';

    if (series.length < 5 && (process.env.PROMETHEUS_URL || '').trim()) {
      const endSec = Math.floor(Date.now() / 1000);
      const startSec = endSec - 6 * 3600;
      const escapedUrl = String(server.url).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const [durSeries, ttfbSeries, upSeries] = await Promise.all([
        fetchPrometheusRangeSeries(`probe_duration_seconds{instance="${escapedUrl}"}`, startSec, endSec, 300),
        fetchPrometheusRangeSeries(
          `probe_http_duration_seconds{phase="processing",instance="${escapedUrl}"}`,
          startSec,
          endSec,
          300
        ),
        fetchPrometheusRangeSeries(`probe_success{instance="${escapedUrl}"}`, startSec, endSec, 300),
      ]);

      if (durSeries.length > 0) {
        const ttfbMap = new Map(ttfbSeries.map(([ts, v]) => [ts, v]));
        const upMap = new Map(upSeries.map(([ts, v]) => [ts, v]));
        series = durSeries.map(([ts, durSec]) => ({
          timestamp: new Date(ts * 1000).toISOString(),
          latencyMs: Math.round(durSec * 1000),
          ttfbMs: Math.round((ttfbMap.get(ts) ?? durSec) * 1000),
          resolveMs: 0,
          connectMs: 0,
          tlsMs: 0,
          transferMs: 0,
          httpStatusCode: (upMap.get(ts) ?? 1) === 1 ? 200 : 0,
          status: (upMap.get(ts) ?? 1) === 1 ? 'up' : 'down',
          mode: 'baseline',
          source: 'prometheus',
          cacheStatus: 'NONE',
        }));
        sourceLabel = 'prometheus';
      }
    }

    const latencies = series.map((s) => s.latencyMs).filter((n) => n > 0);
    const ttfbs = series.map((s) => s.ttfbMs).filter((n) => n > 0);
    const sortedLat = [...latencies].sort((a, b) => a - b);
    const p95Ms =
      sortedLat.length > 0
        ? sortedLat[Math.min(sortedLat.length - 1, Math.ceil(0.95 * sortedLat.length) - 1)]
        : 0;
    const avgLatencyMs =
      latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
    const avgTtfbMs =
      ttfbs.length > 0 ? Math.round(ttfbs.reduce((a, b) => a + b, 0) / ttfbs.length) : 0;
    const upCount = series.filter((s) => s.status === 'up').length;
    const uptimePercent =
      series.length > 0 ? Number(((upCount / series.length) * 100).toFixed(1)) : 100;

    return NextResponse.json(
      {
        monitorId: idCheck.data,
        source: sourceLabel,
        summary: {
          sampleCount: series.length,
          avgLatencyMs,
          avgTtfbMs,
          p95Ms,
          uptimePercent,
          latest: series[series.length - 1] || null,
        },
        series,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('GET /api/monitor/[id]/telemetry error:', err);
    return NextResponse.json({ message: 'Failed to load telemetry' }, { status: 500 });
  }
}
