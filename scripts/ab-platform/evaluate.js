/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

function readJsonOptional(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function getMetrics(res) {
  if (!res || typeof res !== 'object') {
    return {
      successRate: 0,
      p50Latency: 0,
      p95Latency: 0,
      p99Latency: 0,
      rps: 0,
      avgLatency: 0,
      errors: 0,
      timeouts: 0,
      non2xx: 0,
      throughputBytesPerSec: 0,
      avgBytesPerReq: 0,
      peakMemoryMb: 0,
      avgCpuPercent: 0,
      buildTimeMs: 0,
      bootTimeMs: 0,
      bundleSizeKb: 0,
      tailRatio: 0,
      lcpMs: 0,
      fcpMs: 0,
      cls: 0,
      tbtMs: 0,
      jsHeapMb: 0,
      artifactSizeKb: 0,
      totalCompleted: 0,
    };
  }

  const c1xx = Number(res['1xx'] ?? 0);
  const c2xx = Number(res['2xx'] ?? 0);
  const c3xx = Number(res['3xx'] ?? 0);
  const c4xx = Number(res['4xx'] ?? 0);
  const c5xx = Number(res['5xx'] ?? 0);
  const errors = Number(res.errors ?? 0);
  const timeouts = Number(res.timeouts ?? 0);

  const countedResponses = c1xx + c2xx + c3xx + c4xx + c5xx + errors + timeouts;
  const totalRequests =
    countedResponses > 0
      ? countedResponses
      : Number(res?.requests?.total ?? res?.requests?.sent ?? 0);

  const okResponses = c2xx + c3xx;
  const successRate =
    totalRequests > 0 && Number.isFinite(okResponses)
      ? Math.min(100, Math.max(0, Number(((okResponses / totalRequests) * 100).toFixed(2))))
      : 0;

  const extra = res.__driftseekExtra || {};
  const p50Latency = Number(res?.latency?.p50 ?? 0);
  const p99Latency = Number(res?.latency?.p99 ?? 0);
  const rps = Number(res?.requests?.average ?? 0);
  const throughputBytesPerSec = Number(res?.throughput?.average ?? 0);
  const avgBytesPerReq =
    extra.contractBytes > 0
      ? Number(extra.contractBytes)
      : rps > 0 && throughputBytesPerSec > 0
        ? Math.round(throughputBytesPerSec / rps)
        : 0;

  return {
    successRate,
    p50Latency,
    p95Latency: Number(res?.latency?.p95 ?? 0),
    p99Latency,
    rps,
    avgLatency: Number(res?.latency?.average ?? 0),
    errors,
    timeouts,
    non2xx: c4xx + c5xx + errors + timeouts,
    throughputBytesPerSec,
    avgBytesPerReq,
    peakMemoryMb: Number(extra.peakMemoryMb ?? 0),
    avgCpuPercent: Number(extra.avgCpuPercent ?? 0),
    buildTimeMs: Number(extra.buildTimeMs ?? 0),
    bootTimeMs: Number(extra.bootTimeMs ?? 0),
    bundleSizeKb: Number(extra.bundleSizeKb ?? 0),
    tailRatio: p50Latency > 0 ? Number((p99Latency / p50Latency).toFixed(2)) : 0,
    lcpMs: Number(extra.lcpMs ?? 0),
    fcpMs: Number(extra.fcpMs ?? 0),
    cls: Number(extra.cls ?? 0),
    tbtMs: Number(extra.tbtMs ?? 0),
    jsHeapMb: Number(extra.jsHeapMb ?? 0),
    artifactSizeKb: Number(extra.artifactSizeKb ?? 0),
    totalCompleted: totalRequests,
  };
}

function toMetricPayload(m) {
  return {
    requestsPerSecond: m.rps,
    latencyAverage: m.avgLatency,
    latency50th: m.p50Latency,
    latency95th: m.p95Latency,
    latency99th: m.p99Latency,
    successRate: m.successRate,
    errors: m.errors,
    timeouts: m.timeouts,
    non2xx: m.non2xx,
    throughputBytesPerSec: m.throughputBytesPerSec,
    avgBytesPerReq: m.avgBytesPerReq,
    peakMemoryMb: m.peakMemoryMb,
    avgCpuPercent: m.avgCpuPercent,
    buildTimeMs: m.buildTimeMs,
    bootTimeMs: m.bootTimeMs,
    bundleSizeKb: m.bundleSizeKb,
    tailRatio: m.tailRatio,
    lcpMs: m.lcpMs,
    fcpMs: m.fcpMs,
    cls: m.cls,
    tbtMs: m.tbtMs,
    jsHeapMb: m.jsHeapMb,
    artifactSizeKb: m.artifactSizeKb,
  };
}

function fmtDelta(base, cand, unit = '', lowerBetter = false) {
  const diff = cand - base;
  const pct = base > 0 ? ((diff / base) * 100).toFixed(1) : cand === 0 ? '0.0' : '+100.0';
  const sign = diff > 0 ? '+' : '';
  const good = lowerBetter ? diff <= 0 : diff >= 0;
  const icon = Math.abs(Number(pct)) < 1 ? '➖' : good ? '✅' : '⚠️';
  return `${sign}${pct}% (${icon} ${cand}${unit})`;
}

function buildMarkdownSummary({
  passed,
  status,
  baselineBranch,
  candidateBranch,
  detectedStack,
  platform,
  benchmarkMode,
  testPath,
  gateMode,
  failureReason,
  baselineMetrics,
  candidateMetrics,
  workflowRunUrl,
}) {
  const badge = status === 'failed' ? '❌ RUN FAILED' : passed ? '✅ GATE PASSED' : '⛔ REGRESSION DETECTED';
  const lines = [
    `## DriftSeek A/B Benchmark Report — ${badge}`,
    '',
    `- **Branches:** \`${baselineBranch}\` (Baseline) vs \`${candidateBranch}\` (Candidate)`,
    `- **Platform:** \`${platform || 'web-backend'}\` (\`${benchmarkMode || 'http'}\`) | **Stack:** \`${detectedStack || 'auto'}\` | **Target:** \`${testPath || '/'}\` | **Gate:** \`${gateMode}\``,
    '',
    '| Metric | Baseline (A) | Candidate (B) | Delta |',
    '|---|---:|---:|---|',
  ];

  if (benchmarkMode === 'artifact' || benchmarkMode === 'desktop') {
    lines.push(
      `| Artifact / Package Size | ${baselineMetrics.artifactSizeKb} KB | ${candidateMetrics.artifactSizeKb} KB | ${fmtDelta(baselineMetrics.artifactSizeKb, candidateMetrics.artifactSizeKb, ' KB', true)} |`,
      `| Build Time | ${baselineMetrics.buildTimeMs} ms | ${candidateMetrics.buildTimeMs} ms | ${fmtDelta(baselineMetrics.buildTimeMs, candidateMetrics.buildTimeMs, ' ms', true)} |`,
      `| Peak RAM | ${baselineMetrics.peakMemoryMb} MB | ${candidateMetrics.peakMemoryMb} MB | ${fmtDelta(baselineMetrics.peakMemoryMb, candidateMetrics.peakMemoryMb, ' MB', true)} |`,
      `| Avg CPU | ${baselineMetrics.avgCpuPercent}% | ${candidateMetrics.avgCpuPercent}% | ${fmtDelta(baselineMetrics.avgCpuPercent, candidateMetrics.avgCpuPercent, '%', true)} |`
    );
    if (baselineMetrics.bootTimeMs > 0 || candidateMetrics.bootTimeMs > 0) {
      lines.push(
        `| Cold Launch / Test Run | ${baselineMetrics.bootTimeMs} ms | ${candidateMetrics.bootTimeMs} ms | ${fmtDelta(baselineMetrics.bootTimeMs, candidateMetrics.bootTimeMs, ' ms', true)} |`
      );
    }
    if (baselineMetrics.bundleSizeKb > 0 || candidateMetrics.bundleSizeKb > 0) {
      lines.push(
        `| JS/CSS Bundle Size | ${baselineMetrics.bundleSizeKb} KB | ${candidateMetrics.bundleSizeKb} KB | ${fmtDelta(baselineMetrics.bundleSizeKb, candidateMetrics.bundleSizeKb, ' KB', true)} |`
      );
    }
  } else {
    lines.push(
      `| Throughput (RPS) | ${baselineMetrics.rps} req/s | ${candidateMetrics.rps} req/s | ${fmtDelta(baselineMetrics.rps, candidateMetrics.rps, ' req/s', false)} |`,
      `| Avg Latency | ${baselineMetrics.avgLatency} ms | ${candidateMetrics.avgLatency} ms | ${fmtDelta(baselineMetrics.avgLatency, candidateMetrics.avgLatency, ' ms', true)} |`,
      `| P95 Latency | ${baselineMetrics.p95Latency} ms | ${candidateMetrics.p95Latency} ms | ${fmtDelta(baselineMetrics.p95Latency, candidateMetrics.p95Latency, ' ms', true)} |`,
      `| P99 Latency | ${baselineMetrics.p99Latency} ms | ${candidateMetrics.p99Latency} ms | ${fmtDelta(baselineMetrics.p99Latency, candidateMetrics.p99Latency, ' ms', true)} |`,
      `| Tail Ratio (P99/P50) | ${baselineMetrics.tailRatio}x | ${candidateMetrics.tailRatio}x | ${fmtDelta(baselineMetrics.tailRatio, candidateMetrics.tailRatio, 'x', true)} |`,
      `| Success Rate | ${baselineMetrics.successRate}% | ${candidateMetrics.successRate}% | ${fmtDelta(baselineMetrics.successRate, candidateMetrics.successRate, '%', false)} |`,
      `| Peak RAM | ${baselineMetrics.peakMemoryMb} MB | ${candidateMetrics.peakMemoryMb} MB | ${fmtDelta(baselineMetrics.peakMemoryMb, candidateMetrics.peakMemoryMb, ' MB', true)} |`,
      `| Avg CPU | ${baselineMetrics.avgCpuPercent}% | ${candidateMetrics.avgCpuPercent}% | ${fmtDelta(baselineMetrics.avgCpuPercent, candidateMetrics.avgCpuPercent, '%', true)} |`,
      `| Cold Boot Time | ${baselineMetrics.bootTimeMs} ms | ${candidateMetrics.bootTimeMs} ms | ${fmtDelta(baselineMetrics.bootTimeMs, candidateMetrics.bootTimeMs, ' ms', true)} |`
    );

    if (baselineMetrics.lcpMs > 0 || candidateMetrics.lcpMs > 0) {
      lines.push(
        `| Web Vitals LCP | ${baselineMetrics.lcpMs} ms | ${candidateMetrics.lcpMs} ms | ${fmtDelta(baselineMetrics.lcpMs, candidateMetrics.lcpMs, ' ms', true)} |`,
        `| Web Vitals FCP | ${baselineMetrics.fcpMs} ms | ${candidateMetrics.fcpMs} ms | ${fmtDelta(baselineMetrics.fcpMs, candidateMetrics.fcpMs, ' ms', true)} |`,
        `| Web Vitals CLS | ${baselineMetrics.cls} | ${candidateMetrics.cls} | ${fmtDelta(baselineMetrics.cls, candidateMetrics.cls, '', true)} |`,
        `| Total Blocking Time (TBT) | ${baselineMetrics.tbtMs} ms | ${candidateMetrics.tbtMs} ms | ${fmtDelta(baselineMetrics.tbtMs, candidateMetrics.tbtMs, ' ms', true)} |`
      );
      if (baselineMetrics.jsHeapMb > 0 || candidateMetrics.jsHeapMb > 0) {
        lines.push(
          `| Browser JS Heap | ${baselineMetrics.jsHeapMb} MB | ${candidateMetrics.jsHeapMb} MB | ${fmtDelta(baselineMetrics.jsHeapMb, candidateMetrics.jsHeapMb, ' MB', true)} |`
        );
      }
    }

    if (baselineMetrics.bundleSizeKb > 0 || candidateMetrics.bundleSizeKb > 0) {
      lines.push(
        `| JS/CSS Bundle Size | ${baselineMetrics.bundleSizeKb} KB | ${candidateMetrics.bundleSizeKb} KB | ${fmtDelta(baselineMetrics.bundleSizeKb, candidateMetrics.bundleSizeKb, ' KB', true)} |`
      );
    }
    if (baselineMetrics.avgBytesPerReq > 0 || candidateMetrics.avgBytesPerReq > 0) {
      lines.push(
        `| Payload Size | ${baselineMetrics.avgBytesPerReq} B | ${candidateMetrics.avgBytesPerReq} B | ${candidateMetrics.avgBytesPerReq} B |`
      );
    }
  }

  if (failureReason) {
    lines.push('', `> **Gate Finding:** ${failureReason}`);
  }
  if (workflowRunUrl) {
    lines.push('', `[View Workflow Run Logs](${workflowRunUrl})`);
  }
  return lines.join('\n') + '\n';
}

async function fetchGitHubOidcToken(audience) {
  const reqUrl = (process.env.ACTIONS_ID_TOKEN_REQUEST_URL || '').trim();
  const reqToken = (process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN || '').trim();
  if (!reqUrl || !reqToken) return '';

  const target = new URL(reqUrl);
  target.searchParams.set('audience', audience);
  const client = target.protocol === 'https:' ? https : http;

  return new Promise((resolve) => {
    const req = client.request(
      target.toString(),
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${reqToken}`,
          Accept: 'application/json; api-version=2.0',
        },
        timeout: 8000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const parsed = JSON.parse(body);
              resolve(typeof parsed?.value === 'string' ? parsed.value : '');
              return;
            } catch {
              // ignore
            }
          }
          resolve('');
        });
      }
    );
    req.on('error', () => resolve(''));
    req.on('timeout', () => {
      req.destroy();
      resolve('');
    });
    req.end();
  });
}

async function sendResults(apiUrl, payloadStr) {
  if (!apiUrl) {
    console.log('No API URL provided, skipping reporting results.');
    return;
  }

  const url = new URL(apiUrl);
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payloadStr),
  };

  const apiToken = (process.env.SEEK_API_TOKEN || '').trim();
  if (apiToken) {
    headers['x-seek-api-token'] = apiToken;
  } else {
    const oidcToken = await fetchGitHubOidcToken(url.origin);
    if (oidcToken) {
      headers.authorization = `Bearer ${oidcToken}`;
    }
  }

  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const reqPost = client.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: 'POST',
        headers,
      },
      (resPost) => {
        let data = '';
        resPost.on('data', (chunk) => {
          data += chunk;
        });
        resPost.on('end', () => {
          console.log(`Report sent, status code: ${resPost.statusCode}`);
          if (resPost.statusCode && resPost.statusCode >= 400) {
            reject(new Error(`Server responded with ${resPost.statusCode}: ${data}`));
            return;
          }
          resolve(data);
        });
      }
    );

    reqPost.on('error', reject);
    reqPost.write(payloadStr);
    reqPost.end();
  });
}

async function main() {
  const arg1 = process.argv[2];
  let baselinePath = '';
  let candidatePath = '';
  let meta = null;
  let artifactDir = '';

  if (arg1 && fs.existsSync(arg1) && fs.statSync(arg1).isDirectory()) {
    artifactDir = path.resolve(arg1);
    baselinePath = path.join(artifactDir, 'baseline-results.json');
    candidatePath = path.join(artifactDir, 'candidate-results.json');
    meta = readJsonOptional(path.join(artifactDir, 'meta.json'));
  } else {
    baselinePath = arg1 ? path.resolve(arg1) : '';
    candidatePath = process.argv[3] ? path.resolve(process.argv[3]) : '';
  }

  const apiUrl = process.env.EVAL_API_URL || (!meta ? process.argv[4] : '');
  const githubUrl =
    process.env.EVAL_GITHUB_URL ||
    (meta?.targetRepo ? `https://github.com/${meta.targetRepo}` : process.argv[5] || 'Unknown');
  const baselineBranch = process.env.BASELINE_BRANCH || meta?.baselineBranch || process.argv[6] || 'main';
  const candidateBranch =
    process.env.CANDIDATE_BRANCH || meta?.candidateBranch || process.argv[7] || 'candidate';
  const runId = process.env.RUN_ID || meta?.runId || undefined;
  const repoCfg = meta?.repoConfig || {};
  const gateMode =
    (process.env.GATE_MODE || meta?.gateMode || repoCfg.gateMode) === 'strict-speedup'
      ? 'strict-speedup'
      : 'regression-guard';

  const maxP99Pct = Number(repoCfg.maxP99DeltaPercent || (gateMode === 'strict-speedup' ? 5 : 15));
  const maxMemoryPct = Number(repoCfg.maxMemoryDeltaPercent || 35);
  const maxArtifactPct = Number(repoCfg.maxArtifactDeltaPercent || 15);
  const maxLcpPct = Number(repoCfg.maxLcpDeltaPercent || 25);
  const platform = meta?.platform || 'web-backend';
  const benchmarkMode = meta?.benchmarkMode || 'http';

  const baselineRaw = baselinePath ? readJsonOptional(baselinePath) : null;
  const candidateRaw = candidatePath ? readJsonOptional(candidatePath) : null;

  const baselineMetrics = getMetrics(baselineRaw);
  const candidateMetrics = getMetrics(candidateRaw);

  const reasons = [];
  let status = 'completed';
  let passed = true;

  if (meta && (!meta.baselineOk || !meta.candidateOk)) {
    status = 'failed';
    passed = false;
    reasons.push(meta.failureReason || 'Sandbox build or readiness check failed.');
  } else if (!baselineRaw || !candidateRaw) {
    status = 'failed';
    passed = false;
    reasons.push('Missing benchmark result artifacts from sandbox job.');
  } else if (benchmarkMode === 'artifact' || benchmarkMode === 'desktop') {
    console.log(`\n================= MULTI-PLATFORM A/B RESULTS (${platform} / ${benchmarkMode} / ${gateMode}) =================\n`);
    console.log(`[Baseline - ${baselineBranch}]`, baselineMetrics);
    console.log(`[Candidate - ${candidateBranch}]`, candidateMetrics);

    // Memory footprint guard
    if (
      baselineMetrics.peakMemoryMb > 20 &&
      candidateMetrics.peakMemoryMb > baselineMetrics.peakMemoryMb * (1 + maxMemoryPct / 100) &&
      candidateMetrics.peakMemoryMb - baselineMetrics.peakMemoryMb >= 32
    ) {
      passed = false;
      reasons.push(
        `Memory regression: Candidate peak RAM (${candidateMetrics.peakMemoryMb}MB) exceeded +${maxMemoryPct}% limit over Baseline (${baselineMetrics.peakMemoryMb}MB)`
      );
    }

    // Artifact / APK / Binary bloat guard
    if (
      baselineMetrics.artifactSizeKb > 100 &&
      candidateMetrics.artifactSizeKb > baselineMetrics.artifactSizeKb * (1 + maxArtifactPct / 100) &&
      candidateMetrics.artifactSizeKb - baselineMetrics.artifactSizeKb >= 100
    ) {
      passed = false;
      reasons.push(
        `Artifact bloat: Candidate size (${candidateMetrics.artifactSizeKb}KB) exceeded +${maxArtifactPct}% limit over Baseline (${baselineMetrics.artifactSizeKb}KB)`
      );
    }

    // Bundle size guard
    if (
      baselineMetrics.bundleSizeKb > 50 &&
      candidateMetrics.bundleSizeKb > baselineMetrics.bundleSizeKb * 1.25 &&
      candidateMetrics.bundleSizeKb - baselineMetrics.bundleSizeKb >= 50
    ) {
      passed = false;
      reasons.push(
        `Bundle size bloat: Candidate bundle (${candidateMetrics.bundleSizeKb}KB) exceeded +25% over Baseline (${baselineMetrics.bundleSizeKb}KB)`
      );
    }

    // Desktop cold-boot / test runtime regression guard
    if (
      baselineMetrics.bootTimeMs > 200 &&
      candidateMetrics.bootTimeMs > Math.max(baselineMetrics.bootTimeMs * 1.3, baselineMetrics.bootTimeMs + 250)
    ) {
      passed = false;
      reasons.push(
        `Launch/Test runtime regression: Candidate (${candidateMetrics.bootTimeMs}ms) slowed vs Baseline (${baselineMetrics.bootTimeMs}ms)`
      );
    }

    // Build time regression guard
    if (
      baselineMetrics.buildTimeMs > 5000 &&
      candidateMetrics.buildTimeMs > Math.max(baselineMetrics.buildTimeMs * 1.4, baselineMetrics.buildTimeMs + 5000)
    ) {
      passed = false;
      reasons.push(
        `Build time regression: Candidate (${candidateMetrics.buildTimeMs}ms) exceeded +40% over Baseline (${baselineMetrics.buildTimeMs}ms)`
      );
    }

    if (gateMode === 'strict-speedup' && passed) {
      const artifactImproved =
        baselineMetrics.artifactSizeKb > 0 &&
        candidateMetrics.artifactSizeKb <= baselineMetrics.artifactSizeKb * 0.98;
      const bootImproved =
        baselineMetrics.bootTimeMs > 0 &&
        candidateMetrics.bootTimeMs <= baselineMetrics.bootTimeMs * 0.95;
      const buildImproved =
        baselineMetrics.buildTimeMs > 0 &&
        candidateMetrics.buildTimeMs <= baselineMetrics.buildTimeMs * 0.95;

      if (!artifactImproved && !bootImproved && !buildImproved) {
        passed = false;
        reasons.push(
          'Strict speedup gate: Candidate did not measurably improve artifact size (-2%), build speed (-5%), or launch speed (-5%).'
        );
      }
    }
  } else {
    console.log(`\n================= PERFORMANCE A/B TEST RESULTS (${platform} / ${gateMode}) =================\n`);
    console.log(`[Baseline - ${baselineBranch}]`, baselineMetrics);
    console.log(`[Candidate - ${candidateBranch}]`, candidateMetrics);

    if (baselineMetrics.totalCompleted <= 0 || baselineMetrics.rps <= 0) {
      passed = false;
      reasons.push('Baseline handled 0 successful throughput; cannot validate comparison.');
    }

    if (candidateMetrics.totalCompleted <= 0) {
      passed = false;
      reasons.push('Candidate completed 0 requests.');
    }

    // Payload parity guard: prevents broken empty `{}` responses from falsely scoring as speed wins
    if (
      baselineMetrics.avgBytesPerReq > 64 &&
      candidateMetrics.avgBytesPerReq > 0 &&
      candidateMetrics.avgBytesPerReq < baselineMetrics.avgBytesPerReq * 0.25
    ) {
      passed = false;
      reasons.push(
        `Payload parity violation: Candidate response size dropped sharply (${candidateMetrics.avgBytesPerReq}B vs ${baselineMetrics.avgBytesPerReq}B)`
      );
    }

    // Memory footprint guard: prevents trading hidden RAM spikes for marginal speedups
    if (
      baselineMetrics.peakMemoryMb > 20 &&
      candidateMetrics.peakMemoryMb > baselineMetrics.peakMemoryMb * (1 + maxMemoryPct / 100) &&
      candidateMetrics.peakMemoryMb - baselineMetrics.peakMemoryMb >= 32
    ) {
      passed = false;
      reasons.push(
        `Memory regression: Candidate peak RAM (${candidateMetrics.peakMemoryMb}MB) exceeded +${maxMemoryPct}% limit over Baseline (${baselineMetrics.peakMemoryMb}MB)`
      );
    }

    // Browser Web Vitals guards (when Chromium probe ran)
    if (baselineMetrics.lcpMs > 0 && candidateMetrics.lcpMs > 0) {
      const maxLcp = Math.max(baselineMetrics.lcpMs * (1 + maxLcpPct / 100), baselineMetrics.lcpMs + 250);
      if (candidateMetrics.lcpMs > maxLcp) {
        passed = false;
        reasons.push(
          `Web Vitals LCP regression: Candidate (${candidateMetrics.lcpMs}ms) exceeded +${maxLcpPct}% limit (${maxLcp.toFixed(0)}ms)`
        );
      }
    }
    if (candidateMetrics.cls > Math.max(baselineMetrics.cls + 0.05, 0.1)) {
      passed = false;
      reasons.push(
        `Web Vitals CLS regression: Candidate CLS (${candidateMetrics.cls}) exceeded Baseline (${baselineMetrics.cls})`
      );
    }
    if (
      baselineMetrics.bundleSizeKb > 50 &&
      candidateMetrics.bundleSizeKb > baselineMetrics.bundleSizeKb * 1.25 &&
      candidateMetrics.bundleSizeKb - baselineMetrics.bundleSizeKb >= 50
    ) {
      passed = false;
      reasons.push(
        `Bundle size bloat: Candidate JS/CSS bundle (${candidateMetrics.bundleSizeKb}KB) exceeded +25% over Baseline (${baselineMetrics.bundleSizeKb}KB)`
      );
    }

    if (gateMode === 'strict-speedup') {
      if (candidateMetrics.successRate < 99.9) {
        passed = false;
        reasons.push(`Reliability below 99.9% (${candidateMetrics.successRate.toFixed(2)}%)`);
      }
      const maxP99 = Math.max(baselineMetrics.p99Latency * (1 + maxP99Pct / 100), baselineMetrics.p99Latency + 2);
      if (candidateMetrics.p99Latency > maxP99) {
        passed = false;
        reasons.push(
          `Candidate p99 (${candidateMetrics.p99Latency}ms) exceeded ${maxP99Pct}% tolerance (${maxP99.toFixed(2)}ms)`
        );
      }
      const minRps = baselineMetrics.rps * 1.01;
      if (baselineMetrics.rps <= 0 || candidateMetrics.rps < minRps) {
        passed = false;
        reasons.push(
          `Candidate RPS (${candidateMetrics.rps}) did not reach +1% speedup target (${minRps.toFixed(2)})`
        );
      }
    } else {
      if (candidateMetrics.successRate < 99.0 || baselineMetrics.successRate - candidateMetrics.successRate > 0.5) {
        passed = false;
        reasons.push(
          `Reliability regression: Candidate ${candidateMetrics.successRate.toFixed(2)}% vs Baseline ${baselineMetrics.successRate.toFixed(2)}%`
        );
      }
      const maxP99 = Math.max(baselineMetrics.p99Latency * (1 + maxP99Pct / 100), baselineMetrics.p99Latency + 10);
      if (candidateMetrics.p99Latency > maxP99) {
        passed = false;
        reasons.push(
          `Tail latency regression: Candidate p99 (${candidateMetrics.p99Latency}ms) > limit (${maxP99.toFixed(2)}ms)`
        );
      }
      const minRps = baselineMetrics.rps * 0.95;
      if (candidateMetrics.rps < minRps) {
        passed = false;
        reasons.push(
          `Throughput regression: Candidate RPS (${candidateMetrics.rps}) fell >5% below Baseline (${minRps.toFixed(2)})`
        );
      }
    }
  }

  const failureReason = reasons.join(' | ');
  if (!passed) {
    console.error('❌ GATE FAILED:', failureReason);
  } else {
    console.log('✅ ALL GATES PASSED');
  }

  const summaryMd = buildMarkdownSummary({
    passed,
    status,
    baselineBranch,
    candidateBranch,
    detectedStack: meta?.detectedStack,
    platform,
    benchmarkMode,
    testPath: meta?.testPath,
    gateMode,
    failureReason,
    baselineMetrics,
    candidateMetrics,
    workflowRunUrl: meta?.workflowRunUrl,
  });

  if (artifactDir) {
    fs.writeFileSync(path.join(artifactDir, 'summary.md'), summaryMd, 'utf8');
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMd, 'utf8');
  }

  const payload = JSON.stringify({
    githubUrl,
    ...(runId ? { runId } : {}),
    testData: {
      status,
      baselineBranch,
      candidateBranch,
      detectedStack: meta?.detectedStack || undefined,
      platform,
      benchmarkMode,
      gateMode,
      testPath: meta?.testPath || '/',
      ...(failureReason ? { failureReason: failureReason.slice(0, 500) } : {}),
      ...(meta?.workflowRunUrl ? { workflowRunUrl: meta.workflowRunUrl } : {}),
      baselineMetrics: toMetricPayload(baselineMetrics),
      candidateMetrics: toMetricPayload(candidateMetrics),
      passed,
    },
  });

  let reportingError = null;
  try {
    await sendResults(apiUrl, payload);
  } catch (err) {
    reportingError = err;
    console.error('Could not send results:', err);
  }

  if (reportingError || !passed) {
    process.exit(1);
  }
  process.exit(0);
}

main();
