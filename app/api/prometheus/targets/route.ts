/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/db_connect';
import WebServer from '@/lib/models/WebServer';
import SurgeConfig from '@/lib/models/SurgeConfig';
import { getMonitoringMode } from '@/lib/monitoring/schedule';
import { validateUrlSyntax } from '@/lib/security/urlValidator';
import { safeTimingEqual } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

/**
 * Prometheus http_sd_configs endpoint.
 * Preserves ?tier=baseline|surge|all compatibility for existing Prometheus scrape jobs.
 */
export async function GET(req: NextRequest) {
  const sdToken = (process.env.PROMETHEUS_SD_TOKEN || process.env.METRICS_API_TOKEN || '').trim();
  if (sdToken) {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !safeTimingEqual(token, sdToken)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const tierParam = (req.nextUrl.searchParams.get('tier') || 'all').toLowerCase();
  if (!['all', 'baseline', 'surge'].includes(tierParam)) {
    return NextResponse.json(
      { error: 'Invalid tier parameter. Expected baseline, surge, or all.' },
      { status: 400 }
    );
  }

  try {
    await dbConnect();

    const [servers, configs] = await Promise.all([
      WebServer.find({}, { _id: 1, name: 1, url: 1 }).lean(),
      SurgeConfig.find({}, { monitorId: 1, checkIntervalMinutes: 1, baselineInterval: 1 }).lean(),
    ]);

    const configMap = new Map<string, any>();
    for (const cfg of configs) {
      configMap.set(String(cfg.monitorId), cfg);
    }

    const targets: Array<{ targets: string[]; labels: Record<string, string> }> = [];

    for (const server of servers) {
      const urlCheck = validateUrlSyntax(String(server.url || ''), { allowHttp: true });
      if (!urlCheck.valid) continue;

      const monitorId = String(server._id);
      const cfg = configMap.get(monitorId);
      const modeResult = getMonitoringMode(cfg);
      // Fast <=1m monitors route to Prometheus fast-scrape tier (`surge`) seamlessly
      const targetTier = modeResult.intervalMs <= 60_000 ? 'surge' : 'baseline';

      if (tierParam !== 'all' && tierParam !== targetTier) {
        continue;
      }

      targets.push({
        targets: [String(server.url)],
        labels: {
          monitor_id: monitorId,
          monitor_name: String(server.name || 'unnamed').slice(0, 64),
          tier: targetTier,
          mode: modeResult.mode,
        },
      });
    }

    return NextResponse.json(targets, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    console.error('Prometheus targets SD error:', err);
    return NextResponse.json({ error: 'Failed to load Prometheus targets' }, { status: 500 });
  }
}
