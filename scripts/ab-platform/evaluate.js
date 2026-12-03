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

  return {
    successRate,
    p50Latency: Number(res?.latency?.p50 ?? 0),
    p95Latency: Number(res?.latency?.p95 ?? 0),
    p99Latency: Number(res?.latency?.p99 ?? 0),
    rps: Number(res?.requests?.average ?? 0),
    avgLatency: Number(res?.latency?.average ?? 0),
    errors,
    timeouts,
    non2xx: c4xx + c5xx + errors + timeouts,
    throughputBytesPerSec: Number(res?.throughput?.average ?? 0),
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
  };
}

function sendResults(apiUrl, payloadStr) {
  return new Promise((resolve, reject) => {
    if (!apiUrl) {
      console.log('No API URL provided, skipping reporting results.');
      resolve();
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
    }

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

  // Support directory mode (Job 2 artifact dir) AND direct 2-file mode
  if (arg1 && fs.existsSync(arg1) && fs.statSync(arg1).isDirectory()) {
    const dir = path.resolve(arg1);
    baselinePath = path.join(dir, 'baseline-results.json');
    candidatePath = path.join(dir, 'candidate-results.json');
    meta = readJsonOptional(path.join(dir, 'meta.json'));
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
  const gateMode =
    (process.env.GATE_MODE || meta?.gateMode) === 'strict-speedup'
      ? 'strict-speedup'
      : 'regression-guard';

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
  } else {
    console.log(`\n================= PERFORMANCE A/B TEST RESULTS (${gateMode}) =================\n`);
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

    if (gateMode === 'strict-speedup') {
      if (candidateMetrics.successRate < 99.9) {
        passed = false;
        reasons.push(
          `Reliability below 99.9% (${candidateMetrics.successRate.toFixed(2)}%)`
        );
      }
      const maxP99 = Math.max(baselineMetrics.p99Latency * 1.05, baselineMetrics.p99Latency + 2);
      if (candidateMetrics.p99Latency > maxP99) {
        passed = false;
        reasons.push(
          `Candidate p99 (${candidateMetrics.p99Latency}ms) exceeded 5% tolerance (${maxP99.toFixed(2)}ms)`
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
      // Regression-Guard mode: prevents false rejections from ~5% shared runner CPU jitter
      if (candidateMetrics.successRate < 99.0 || baselineMetrics.successRate - candidateMetrics.successRate > 0.5) {
        passed = false;
        reasons.push(
          `Reliability regression: Candidate ${candidateMetrics.successRate.toFixed(2)}% vs Baseline ${baselineMetrics.successRate.toFixed(2)}%`
        );
      }
      const maxP99 = Math.max(baselineMetrics.p99Latency * 1.15, baselineMetrics.p99Latency + 10);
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

  const payload = JSON.stringify({
    githubUrl,
    ...(runId ? { runId } : {}),
    testData: {
      status,
      baselineBranch,
      candidateBranch,
      detectedStack: meta?.detectedStack || undefined,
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
