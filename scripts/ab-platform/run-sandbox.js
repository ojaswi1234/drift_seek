/* eslint-disable @typescript-eslint/no-require-imports */
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { detectStack } = require('./detect-stack');

function runCmd(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    ...opts,
  });
}

function tryCmd(cmd, args) {
  try {
    return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  } catch {
    return null;
  }
}

function httpProbe(urlStr, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve({ ok: true, status: res.statusCode || 0 });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0 });
    });
    req.on('error', () => {
      resolve({ ok: false, status: 0 });
    });
  });
}

async function waitForAppEndpoint(hostPort, requestedPath, timeoutMs = 90000) {
  const candidatePaths =
    requestedPath && requestedPath !== 'auto'
      ? [requestedPath.startsWith('/') ? requestedPath : `/${requestedPath}`]
      : ['/health', '/api/health', '/healthz', '/ready', '/status', '/'];

  const deadline = Date.now() + timeoutMs;
  let lastSeenStatus = 0;

  while (Date.now() < deadline) {
    for (const p of candidatePaths) {
      const target = `http://127.0.0.1:${hostPort}${p}`;
      const res = await httpProbe(target, 2000);
      if (res.ok) {
        lastSeenStatus = res.status;
        if (res.status >= 200 && res.status < 400) {
          return { ready: true, targetUrl: target, path: p, status: res.status };
        }
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  // Fallback: if server is actively responding on / with 404/etc. rather than dead, allow explicit path or /
  if (lastSeenStatus > 0) {
    const fallbackPath = candidatePaths[candidatePaths.length - 1];
    return {
      ready: false,
      reason: `Server responded with HTTP ${lastSeenStatus} (expected 2xx/3xx). Specify a valid Test Path or health route.`,
      targetUrl: `http://127.0.0.1:${hostPort}${fallbackPath}`,
      path: fallbackPath,
      status: lastSeenStatus,
    };
  }

  return {
    ready: false,
    reason: `Server did not open port ${hostPort} within ${Math.round(timeoutMs / 1000)}s.`,
    targetUrl: null,
    path: candidatePaths[0],
    status: 0,
  };
}

function copyTreeWithoutGit(srcDir, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (src) => path.basename(src) !== '.git',
  });
}

async function runBranchBenchmark({
  label,
  sourceDir,
  hostPort,
  outputPath,
  buildCommand,
  startCommand,
  testPath,
  appPort,
  runtimeEnvFile,
}) {
  const cleanDir = `/tmp/ab-src-${label}`;
  const netName = `ab-net-${label}`;
  const appContainer = `ab-app-${label}`;
  const imageTag = `ab-img-${label}:latest`;
  const sidecars = [];

  copyTreeWithoutGit(sourceDir, cleanDir);
  const spec = detectStack(cleanDir, { buildCommand, startCommand, port: appPort });
  console.log(`[Sandbox:${label}] Detected stack:`, JSON.stringify(spec));

  const cleanup = () => {
    tryCmd('docker', ['rm', '-f', appContainer]);
    for (const sc of sidecars) {
      tryCmd('docker', ['rm', '-f', sc]);
    }
    tryCmd('docker', ['network', 'rm', netName]);
    if (spec.mode === 'dockerfile') {
      tryCmd('docker', ['rmi', '-f', imageTag]);
    }
    try {
      fs.rmSync(cleanDir, { recursive: true, force: true });
    } catch {
      // Container build artifacts may be root-owned; remove cleanly via ephemeral container
      tryCmd('docker', ['run', '--rm', '-v', `${cleanDir}:/clean`, 'alpine:latest', 'sh', '-c', 'rm -rf /clean/* /clean/.[!.]*']);
      fs.rmSync(cleanDir, { recursive: true, force: true });
    }
  };

  try {
    tryCmd('docker', ['network', 'rm', netName]);
    runCmd('docker', ['network', 'create', netName]);

    if (spec.dbServices.needsMongo) {
      const name = `ab-mongo-${label}`;
      tryCmd('docker', ['rm', '-f', name]);
      runCmd('docker', [
        'run',
        '-d',
        '--rm',
        '--name',
        name,
        '--network',
        netName,
        '--network-alias',
        'mongo',
        '--network-alias',
        'mongodb',
        '--memory=512m',
        'mongo:7',
      ]);
      sidecars.push(name);
    }

    if (spec.dbServices.needsPostgres) {
      const name = `ab-postgres-${label}`;
      tryCmd('docker', ['rm', '-f', name]);
      runCmd('docker', [
        'run',
        '-d',
        '--rm',
        '--name',
        name,
        '--network',
        netName,
        '--network-alias',
        'postgres',
        '--network-alias',
        'db',
        '-e',
        'POSTGRES_PASSWORD=postgres',
        '-e',
        'POSTGRES_DB=driftseek_ab',
        '--memory=512m',
        'postgres:16-alpine',
      ]);
      sidecars.push(name);
    }

    if (spec.dbServices.needsRedis) {
      const name = `ab-redis-${label}`;
      tryCmd('docker', ['rm', '-f', name]);
      runCmd('docker', [
        'run',
        '-d',
        '--rm',
        '--name',
        name,
        '--network',
        netName,
        '--network-alias',
        'redis',
        '--memory=256m',
        'redis:7-alpine',
      ]);
      sidecars.push(name);
    }

    if (sidecars.length > 0) {
      // Allow sidecar DBs brief initialization before starting app
      await new Promise((r) => setTimeout(r, 4000));
    }

    const commonEnvArgs = [
      '-e', `PORT=${spec.port}`,
      '-e', `SERVER_PORT=${spec.port}`,
      '-e', 'HOST=0.0.0.0',
      '-e', 'NODE_ENV=production',
      '-e', 'MONGO_URI=mongodb://mongo:27017/driftseek_ab',
      '-e', 'MONGODB_URI=mongodb://mongo:27017/driftseek_ab',
      '-e', 'DATABASE_URL=postgresql://postgres:postgres@postgres:5432/driftseek_ab',
      '-e', 'REDIS_URL=redis://redis:6379',
      '-e', 'JWT_SECRET=driftseek_sandbox_jwt_secret_12345',
      '-e', 'SECRET_KEY=driftseek_sandbox_secret_key_12345',
      '-e', 'NEXTAUTH_SECRET=driftseek_sandbox_nextauth_secret',
    ];

    tryCmd('docker', ['rm', '-f', appContainer]);

    const securityFlags = [
      '--cap-drop=ALL',
      '--cap-add=CHOWN',
      '--cap-add=DAC_OVERRIDE',
      '--cap-add=SETGID',
      '--cap-add=SETUID',
      '--security-opt=no-new-privileges',
      '--pids-limit=256',
      '--memory=2g',
      '--cpus=1.5',
    ];

    const hasEnvFile = Boolean(runtimeEnvFile && fs.existsSync(runtimeEnvFile));
    const envFileFlags = hasEnvFile ? ['--env-file', runtimeEnvFile] : [];

    if (spec.mode === 'dockerfile') {
      runCmd('docker', ['build', '-t', imageTag, spec.dockerfileContext]);
      runCmd('docker', [
        'run',
        '-d',
        '--name',
        appContainer,
        '--network',
        netName,
        ...securityFlags,
        '-p',
        `127.0.0.1:${hostPort}:${spec.port}`,
        ...commonEnvArgs,
        ...envFileFlags,
        imageTag,
      ]);
    } else {
      const workSubdir = spec.relDir && spec.relDir !== '.' ? `/app/${spec.relDir}` : '/app';
      const innerScript = `set -e\ncd "${workSubdir}"\n${spec.buildCmd}\nexec sh -c ${JSON.stringify(spec.startCmd)}`;
      runCmd('docker', [
        'run',
        '-d',
        '--name',
        appContainer,
        '--network',
        netName,
        ...securityFlags,
        '-p',
        `127.0.0.1:${hostPort}:${spec.port}`,
        '-v',
        `${cleanDir}:/app`,
        ...commonEnvArgs,
        ...envFileFlags,
        spec.image,
        'sh',
        '-c',
        innerScript,
      ]);
    }

    const readiness = await waitForAppEndpoint(hostPort, testPath, 120000);
    if (!readiness.ready) {
      const logs = tryCmd('docker', ['logs', '--tail', '40', appContainer]) || '';
      console.error(`[Sandbox:${label}] Container logs:\n${logs}`);
      return {
        ok: false,
        stack: spec.stack,
        testPath: readiness.path,
        reason: `[${label}] ${readiness.reason}`,
      };
    }

    console.log(`[Sandbox:${label}] Warm-up on ${readiness.targetUrl}`);
    runCmd('autocannon', ['-c', '10', '-d', '5', readiness.targetUrl]);

    console.log(`[Sandbox:${label}] Benchmarking ${readiness.targetUrl}`);
    const benchJson = runCmd(
      'autocannon',
      ['-c', '50', '-d', '20', '-j', readiness.targetUrl],
      { capture: true }
    );
    fs.writeFileSync(outputPath, benchJson, 'utf8');

    return {
      ok: true,
      stack: spec.stack,
      testPath: readiness.path,
    };
  } finally {
    cleanup();
  }
}

async function main() {
  const baselineDir = process.env.BASELINE_DIR || './baseline';
  const candidateDir = process.env.CANDIDATE_DIR || './candidate';
  const artifactDir = process.env.ARTIFACT_DIR || './ab-artifacts';
  const buildCommand = process.env.BUILD_COMMAND || '';
  const startCommand = process.env.START_COMMAND || '';
  const testPath = process.env.TEST_PATH || 'auto';
  const appPort = process.env.APP_PORT ? Number(process.env.APP_PORT) : undefined;
  const runtimeEnvFile = (process.env.RUNTIME_ENV_FILE || '').trim();

  fs.mkdirSync(artifactDir, { recursive: true });

  const baseOut = path.join(artifactDir, 'baseline-results.json');
  const candOut = path.join(artifactDir, 'candidate-results.json');
  const metaOut = path.join(artifactDir, 'meta.json');

  const meta = {
    runId: process.env.RUN_ID || '',
    targetRepo: process.env.TARGET_REPO || '',
    baselineBranch: process.env.BASELINE_BRANCH || 'main',
    candidateBranch: process.env.CANDIDATE_BRANCH || 'candidate',
    gateMode: process.env.GATE_MODE || 'regression-guard',
    workflowRunUrl: process.env.WORKFLOW_RUN_URL || '',
    detectedStack: 'unknown',
    testPath: '/',
    baselineOk: false,
    candidateOk: false,
    failureReason: '',
  };

  try {
    const baseRes = await runBranchBenchmark({
      label: 'baseline',
      sourceDir: path.resolve(baselineDir),
      hostPort: 18081,
      outputPath: baseOut,
      buildCommand,
      startCommand,
      testPath,
      appPort,
      runtimeEnvFile,
    });
    meta.detectedStack = baseRes.stack || meta.detectedStack;
    meta.testPath = baseRes.testPath || meta.testPath;
    meta.baselineOk = Boolean(baseRes.ok);

    if (!baseRes.ok) {
      meta.failureReason = baseRes.reason || 'Baseline benchmark failed';
      fs.writeFileSync(metaOut, JSON.stringify(meta, null, 2));
      process.exit(1);
    }

    const candRes = await runBranchBenchmark({
      label: 'candidate',
      sourceDir: path.resolve(candidateDir),
      hostPort: 18082,
      outputPath: candOut,
      buildCommand,
      startCommand,
      testPath,
      appPort,
      runtimeEnvFile,
    });
    meta.candidateOk = Boolean(candRes.ok);

    if (!candRes.ok) {
      meta.failureReason = candRes.reason || 'Candidate benchmark failed';
      fs.writeFileSync(metaOut, JSON.stringify(meta, null, 2));
      process.exit(1);
    }

    fs.writeFileSync(metaOut, JSON.stringify(meta, null, 2));
  } catch (err) {
    meta.failureReason = err instanceof Error ? err.message : 'Sandbox execution error';
    fs.writeFileSync(metaOut, JSON.stringify(meta, null, 2));
    console.error('[Sandbox FATAL]', err);
    process.exit(1);
  } finally {
    if (runtimeEnvFile) {
      fs.rmSync(runtimeEnvFile, { force: true });
    }
  }
}

main();
