import MonitorMetric from '@/lib/models/MonitorMetric';
import { inspectTlsCertificate, safeFetchWithRedirects } from '@/lib/security/urlValidator';
import { extractHeaderSignals, probeTargetWithBlackbox } from '@/lib/monitoring/probe';

export interface ReadinessCheckItem {
  name: string;
  passed: boolean;
  message: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface TelemetrySampleSummary {
  timestamp: string;
  latencyMs: number;
  ttfbMs: number;
  status: 'up' | 'down';
  mode: string;
  cacheStatus: string;
}

export interface TelemetrySummary {
  sampleCount: number;
  baselineTtfbMs: number | null;
  recentTtfbMs: number | null;
  jitterMs: number | null;
  p95LatencyMs: number | null;
  errorRatePercent: number;
  ttfbGrowthRatio: number | null;
  lastCacheStatus: string;
  telemetrySource: 'prometheus' | 'blackbox' | 'mongodb-history' | 'heuristic';
  recentSamples: TelemetrySampleSummary[];
}

export interface HealthAuditResult {
  score: number;
  sslDaysUntilExpiry: number | null;
  checks: ReadinessCheckItem[];
  recommendations: string[];
  telemetry: TelemetrySummary;
}

export type ReadinessReportResult = HealthAuditResult;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function stdDev(values: number[]): number | null {
  if (values.length < 2) return values.length === 1 ? 0 : null;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Math.round(Math.sqrt(variance));
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

async function queryPrometheusInstant(promql: string): Promise<number | null> {
  const promUrl = (process.env.PROMETHEUS_URL || '').trim();
  if (!promUrl) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);
  try {
    const endpoint = `${promUrl.replace(/\/+$/, '')}/api/v1/query?query=${encodeURIComponent(promql)}`;
    const res = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const rawVal = data?.data?.result?.[0]?.value?.[1];
    const parsed = Number(rawVal);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function computeHistoricalTelemetry(
  monitorId: string,
  url: string
): Promise<TelemetrySummary> {
  const docs = await MonitorMetric.find({ monitorId })
    .sort({ timestamp: -1 })
    .limit(200)
    .lean();

  const escapedUrl = url.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const [promTtfbSec, promJitterSec] = await Promise.all([
    queryPrometheusInstant(
      `probe_http_duration_seconds{phase="processing",instance="${escapedUrl}"}`
    ),
    queryPrometheusInstant(
      `stddev_over_time(probe_duration_seconds{instance="${escapedUrl}"}[15m])`
    ),
  ]);

  const validSamples = docs.filter((d) => typeof d.latencyMs === 'number');
  const sampleCount = validSamples.length;
  const allTtfb = validSamples
    .map((d) => (d.ttfbMs && d.ttfbMs > 0 ? d.ttfbMs : d.latencyMs))
    .filter((n) => n > 0);

  const recentSlice = validSamples.slice(0, 15);
  const recentTtfbValues = recentSlice
    .map((d) => (d.ttfbMs && d.ttfbMs > 0 ? d.ttfbMs : d.latencyMs))
    .filter((n) => n > 0);

  const baselineTtfbMs = median(allTtfb);
  const recentTtfbMs =
    promTtfbSec !== null
      ? Math.round(promTtfbSec * 1000)
      : recentTtfbValues.length > 0
        ? Math.round(recentTtfbValues.reduce((a, b) => a + b, 0) / recentTtfbValues.length)
        : null;

  const jitterMs =
    promJitterSec !== null ? Math.round(promJitterSec * 1000) : stdDev(recentTtfbValues);
  const p95LatencyMs = percentile(
    validSamples.map((d) => d.latencyMs).filter((n) => n > 0),
    95
  );
  const downCount = validSamples.filter((d) => d.status === 'down').length;
  const errorRatePercent =
    sampleCount > 0 ? Math.round((downCount / sampleCount) * 1000) / 10 : 0;

  const ttfbGrowthRatio =
    baselineTtfbMs && baselineTtfbMs > 0 && recentTtfbMs !== null
      ? Number((recentTtfbMs / baselineTtfbMs).toFixed(2))
      : null;

  const telemetrySource: TelemetrySummary['telemetrySource'] =
    promTtfbSec !== null || promJitterSec !== null
      ? 'prometheus'
      : sampleCount > 0
        ? 'mongodb-history'
        : 'heuristic';

  return {
    sampleCount,
    baselineTtfbMs: baselineTtfbMs !== null ? Math.round(baselineTtfbMs) : null,
    recentTtfbMs,
    jitterMs,
    p95LatencyMs,
    errorRatePercent,
    ttfbGrowthRatio,
    lastCacheStatus: validSamples[0]?.cacheStatus || 'NONE',
    telemetrySource,
    recentSamples: [...recentSlice].reverse().map((d) => ({
      timestamp: new Date(d.timestamp).toISOString(),
      latencyMs: d.latencyMs,
      ttfbMs: d.ttfbMs || d.latencyMs,
      status: d.status === 'down' ? 'down' : 'up',
      mode: d.mode || 'baseline',
      cacheStatus: d.cacheStatus || 'NONE',
    })),
  };
}

/**
 * Runs a factual infrastructure & telemetry diagnostic (SSL cert expiry, protocol,
 * compression, edge cache behavior, and live TTFB/jitter) without speculative formulas.
 */
export async function generateReadinessAndForecast(
  monitorId: string,
  url: string,
  checks: {
    cdn?: boolean;
    compression?: boolean;
    protocol?: boolean;
    cacheHeaders?: boolean;
    sslExpiry?: boolean;
  } = { cdn: true, compression: true, protocol: true, cacheHeaders: true, sslExpiry: true }
): Promise<HealthAuditResult> {
  const results: HealthAuditResult = {
    score: 0,
    sslDaysUntilExpiry: null,
    checks: [],
    recommendations: [],
    telemetry: {
      sampleCount: 0,
      baselineTtfbMs: null,
      recentTtfbMs: null,
      jitterMs: null,
      p95LatencyMs: null,
      errorRatePercent: 0,
      ttfbGrowthRatio: null,
      lastCacheStatus: 'NONE',
      telemetrySource: 'heuristic',
      recentSamples: [],
    },
  };

  let passedCount = 0;
  let totalChecks = 0;

  const blackboxUrl = (process.env.BLACKBOX_URL || '').trim();
  const [{ response: res, finalUrl }, telemetry, blackboxAudit] = await Promise.all([
    safeFetchWithRedirects(url, {
      method: 'GET',
      timeoutMs: 15000,
      allowHttp: true,
      headers: {
        'Accept-Encoding': 'gzip, br',
        'User-Agent': 'DriftSeek-HealthBot/1.0',
      },
    }),
    computeHistoricalTelemetry(monitorId, url),
    blackboxUrl ? probeTargetWithBlackbox(url, blackboxUrl, 'http_2xx') : null,
  ]);
  await res.body?.cancel().catch(() => {});

  const headersObj: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    headersObj[key.toLowerCase()] = value;
  });

  const { cdnProvider, cacheStatus, compressed } = extractHeaderSignals(headersObj);
  if (telemetry.lastCacheStatus === 'NONE' && cacheStatus !== 'NONE') {
    telemetry.lastCacheStatus = cacheStatus;
  }
  if (blackboxAudit && telemetry.telemetrySource === 'heuristic') {
    telemetry.telemetrySource = 'blackbox';
    if (telemetry.recentTtfbMs === null && blackboxAudit.ttfbMs > 0) {
      telemetry.recentTtfbMs = blackboxAudit.ttfbMs;
    }
  }
  results.telemetry = telemetry;

  const cacheControl = headersObj['cache-control'] || '';
  const altSvc = headersObj['alt-svc'] || '';

  const tlsInfo =
    checks.protocol !== false || checks.sslExpiry !== false
      ? await inspectTlsCertificate(finalUrl, 5000)
      : null;

  results.sslDaysUntilExpiry =
    typeof tlsInfo?.daysUntilExpiry === 'number' ? tlsInfo.daysUntilExpiry : null;

  if (checks.sslExpiry !== false) {
    totalChecks++;
    if (!tlsInfo?.isHttps) {
      results.checks.push({
        name: 'SSL Certificate',
        passed: false,
        message: 'Target is serving plain HTTP without HTTPS encryption',
        severity: 'critical',
      });
      results.recommendations.push('Enable HTTPS with a valid TLS certificate');
    } else if (!tlsInfo.authorized || tlsInfo.daysUntilExpiry === null) {
      results.checks.push({
        name: 'SSL Certificate',
        passed: false,
        message: `TLS verification failed: ${tlsInfo.error || 'Untrusted or invalid certificate'}`,
        severity: 'critical',
      });
      results.recommendations.push('Fix or replace the invalid TLS certificate');
    } else if (tlsInfo.daysUntilExpiry > 14) {
      passedCount++;
      results.checks.push({
        name: 'SSL Certificate',
        passed: true,
        message: `Valid TLS cert (${tlsInfo.daysUntilExpiry} days remaining, expires ${tlsInfo.validTo?.slice(0, 10)})`,
        severity: 'info',
      });
    } else {
      results.checks.push({
        name: 'SSL Certificate',
        passed: false,
        message:
          tlsInfo.daysUntilExpiry <= 0
            ? 'SSL certificate has expired'
            : `Certificate expires in ${tlsInfo.daysUntilExpiry} days — renew soon`,
        severity: 'critical',
      });
      results.recommendations.push('Renew TLS certificate before expiry causes downtime');
    }
  }

  if (checks.protocol !== false) {
    totalChecks++;
    const alpn = tlsInfo?.alpnProtocol || '';
    const isModernProtocol =
      altSvc.includes('h3') ||
      altSvc.includes('h2') ||
      alpn === 'h2' ||
      alpn === 'h3' ||
      blackboxAudit?.httpVersion === 'HTTP/2' ||
      blackboxAudit?.httpVersion === 'HTTP/3';

    if (isModernProtocol) {
      passedCount++;
      results.checks.push({
        name: 'HTTP Protocol',
        passed: true,
        message: `Using ${alpn || blackboxAudit?.httpVersion || altSvc}`,
        severity: 'info',
      });
    } else {
      results.checks.push({
        name: 'HTTP Protocol',
        passed: false,
        message: tlsInfo?.isHttps
          ? 'Using HTTP/1.1 — HTTP/2 or HTTP/3 reduces connection multiplexing overhead'
          : 'Plain HTTP detected',
        severity: 'warning',
      });
    }
  }

  if (checks.compression !== false) {
    totalChecks++;
    const hasCompression = compressed || Boolean(blackboxAudit?.compressed);
    if (hasCompression) {
      passedCount++;
      results.checks.push({
        name: 'Compression',
        passed: true,
        message: `Enabled (${headersObj['content-encoding'] || 'compressed payload'})`,
        severity: 'info',
      });
    } else {
      results.checks.push({
        name: 'Compression',
        passed: false,
        message: 'No Gzip/Brotli compression header detected on GET response',
        severity: 'warning',
      });
      results.recommendations.push('Enable Brotli or Gzip compression on your reverse proxy/CDN');
    }
  }

  if (checks.cdn !== false) {
    // Informational fact check — direct API origins without CDN headers should not be penalized harshly
    results.checks.push({
      name: 'CDN / Edge Layer',
      passed: true,
      message: cdnProvider
        ? `Edge detected: ${cdnProvider}${cacheStatus !== 'NONE' ? ` (Cache: ${cacheStatus})` : ''}`
        : 'Direct origin response (no public CDN proxy header observed)',
      severity: 'info',
    });
  }

  if (checks.cacheHeaders !== false) {
    // Report Cache-Control neutrally: `no-store` is valid/expected for dynamic APIs & authenticated apps
    const isExplicitPrivate =
      cacheControl.includes('no-store') || cacheControl.includes('private');
    results.checks.push({
      name: 'Cache Policy',
      passed: true,
      message: isExplicitPrivate
        ? `Private / dynamic response policy (${cacheControl})`
        : cacheControl
          ? `Cache-Control: ${cacheControl}`
          : 'No explicit Cache-Control header present',
      severity: 'info',
    });
  }

  const liveTtfb = telemetry.recentTtfbMs ?? blackboxAudit?.ttfbMs ?? null;
  if (liveTtfb !== null && liveTtfb > 0) {
    totalChecks++;
    if (liveTtfb <= 500) {
      passedCount++;
      results.checks.push({
        name: 'Origin TTFB',
        passed: true,
        message: `Live TTFB: ${liveTtfb}ms${liveTtfb <= 200 ? ' (fast)' : ' (normal)'}`,
        severity: 'info',
      });
    } else {
      results.checks.push({
        name: 'Origin TTFB',
        passed: false,
        message: `Elevated live TTFB: ${liveTtfb}ms`,
        severity: liveTtfb > 1000 ? 'critical' : 'warning',
      });
      results.recommendations.push(
        `Origin TTFB is ${liveTtfb}ms — inspect DB queries or upstream bottlenecks`
      );
    }
  }

  if (telemetry.sampleCount >= 3 && telemetry.jitterMs !== null && telemetry.baselineTtfbMs) {
    totalChecks++;
    const jitterRatio = telemetry.jitterMs / Math.max(1, telemetry.baselineTtfbMs);
    const highJitter = jitterRatio > 0.6 || (telemetry.ttfbGrowthRatio ?? 1) > 1.8;
    if (!highJitter) {
      passedCount++;
      results.checks.push({
        name: 'Latency Stability',
        passed: true,
        message: `Median ${telemetry.baselineTtfbMs}ms, Jitter ±${telemetry.jitterMs}ms (${telemetry.sampleCount} checks)`,
        severity: 'info',
      });
    } else {
      results.checks.push({
        name: 'Latency Stability',
        passed: false,
        message: `Unstable response times: ±${telemetry.jitterMs}ms jitter (${telemetry.ttfbGrowthRatio ?? 1}x median)`,
        severity: 'warning',
      });
    }
  }

  results.score = totalChecks > 0 ? Math.round((passedCount / totalChecks) * 100) : 100;
  return results;
}
