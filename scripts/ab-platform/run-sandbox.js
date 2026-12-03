/* eslint-disable @typescript-eslint/no-require-imports */
const { execFile, execFileSync, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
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

function spawnCaptureAsync(cmd, args, timeoutMs = 0) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
    }
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(0, 400)}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function inspectContainerState(containerName) {
  if (!containerName) {
    return { exists: false, running: false, oomKilled: false, exitCode: 0 };
  }
  const out = tryCmd('docker', [
    'inspect',
    '--format={{.State.Running}}|{{.State.OOMKilled}}|{{.State.ExitCode}}',
    containerName,
  ]);
  if (!out) {
    return { exists: false, running: false, oomKilled: false, exitCode: 0 };
  }
  const [runningStr, oomStr, codeStr] = out.trim().split('|');
  return {
    exists: true,
    running: runningStr === 'true',
    oomKilled: oomStr === 'true',
    exitCode: Number(codeStr || 0),
  };
}

function computeResourceBudget(sidecarReservedMb = 0, hostMbOverride = 0, isHeavyBuild = false) {
  const totalHostMb =
    hostMbOverride > 0 ? hostMbOverride : Math.round(os.totalmem() / (1024 * 1024));
  const hostReserveMb = Math.max(1280, Math.round(totalHostMb * 0.25));
  const availableMb = totalHostMb - sidecarReservedMb - hostReserveMb;
  const ceilingMb = isHeavyBuild ? 6144 : 4096;
  const containerMemMb = Math.max(1536, Math.min(ceilingMb, availableMb));
  return {
    totalHostMb,
    containerMemMb,
    nodeHeapMb: Math.floor(containerMemMb * 0.7),
    jvmHeapMb: Math.floor(containerMemMb * 0.52),
    dartHeapMb: Math.floor(containerMemMb * 0.6),
    goMemLimitMb: Math.floor(containerMemMb * 0.7),
  };
}

/**
 * Proactively clamps committed repo memory settings (e.g. hardcoded `-Xmx4g` or
 * `org.gradle.parallel=true` in Android/Java `gradle.properties`) inside the
 * disposable `/tmp/ab-src-*` workspace copy BEFORE launching the build container,
 * preventing OOM crashes before they happen.
 */
function autoTuneTempWorkspaceConfigs(cleanDir, budget) {
  const gradleCandidates = [
    path.join(cleanDir, 'gradle.properties'),
    path.join(cleanDir, 'android', 'gradle.properties'),
  ];

  for (const gpPath of gradleCandidates) {
    if (!fs.existsSync(gpPath)) continue;
    try {
      const existing = fs.readFileSync(gpPath, 'utf8');
      const filteredLines = existing
        .split(/\r?\n/)
        .filter(
          (line) =>
            !/^\s*org\.gradle\.(jvmargs|daemon|parallel|workers\.max)\s*=/.test(line)
        );
      filteredLines.push(
        `org.gradle.jvmargs=-Xmx${budget.jvmHeapMb}m -XX:MaxMetaspaceSize=512m -XX:+HeapDumpOnOutOfMemoryError`,
        'org.gradle.daemon=false',
        'org.gradle.parallel=false',
        'org.gradle.workers.max=2'
      );
      fs.writeFileSync(gpPath, filteredLines.join('\n') + '\n', 'utf8');
    } catch {
      // ignore read-only edge cases
    }
  }
}

function parseDockerMemToMb(memUsageStr) {
  // Format e.g. "142.5MiB / 2GiB" or "1.2GiB / 2GiB"
  const used = String(memUsageStr || '').split('/')[0].trim();
  const match = used.match(/^(\d+(?:\.\d+)?)\s*(B|KiB|MiB|GiB|KB|MB|GB)/i);
  if (!match) return 0;
  const num = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit.startsWith('g')) return Math.round(num * 1024);
  if (unit.startsWith('m')) return Math.round(num);
  if (unit.startsWith('k')) return Number((num / 1024).toFixed(2));
  return 0;
}

function sampleDockerStatsAsync(containerName) {
  return new Promise((resolve) => {
    execFile(
      'docker',
      ['stats', '--no-stream', '--format', '{{.MemUsage}}|{{.CPUPerc}}', containerName],
      { timeout: 3000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const [memPart, cpuPart] = stdout.trim().split('|');
        const memMb = parseDockerMemToMb(memPart);
        const cpuPct = parseFloat(String(cpuPart || '0').replace('%', '')) || 0;
        resolve({ memMb, cpuPct });
      }
    );
  });
}

function computeStaticBundleKb(workDir) {
  const candidateDirs = [
    path.join(workDir, '.next', 'static'),
    path.join(workDir, 'dist', 'assets'),
    path.join(workDir, 'dist'),
    path.join(workDir, 'build', 'static'),
    path.join(workDir, 'build'),
  ];

  let targetDir = null;
  for (const d of candidateDirs) {
    if (fs.existsSync(d) && fs.statSync(d).isDirectory()) {
      targetDir = d;
      break;
    }
  }
  if (!targetDir) return 0;

  let totalBytes = 0;
  const walk = (dir, depth = 0) => {
    if (depth > 5) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(full, depth + 1);
      } else if (/\.(js|mjs|css)$/i.test(entry.name)) {
        try {
          totalBytes += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  };
  walk(targetDir);
  return Math.round(totalBytes / 1024);
}

function computeArtifactSizeKb(workDir, artifactDirs = []) {
  const dirsToScan = artifactDirs.length > 0 ? artifactDirs : ['dist', 'build', 'out', 'release'];
  let totalBytes = 0;
  const visited = new Set();

  const walk = (dir, depth = 0) => {
    if (depth > 6 || !fs.existsSync(dir)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '.git') {
          walk(full, depth + 1);
        }
      } else {
        try {
          totalBytes += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  };

  for (const rel of dirsToScan) {
    const abs = path.resolve(workDir, rel);
    if (!visited.has(abs) && fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      visited.add(abs);
      walk(abs, 0);
    }
  }
  return Math.round(totalBytes / 1024);
}

function resolvePlaywrightCore() {
  try {
    return require('playwright-core');
  } catch {
    // Also check npm global root (used when playwright-core is installed globally on runner)
    try {
      const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
      const candidate = path.join(globalRoot, 'playwright-core');
      if (fs.existsSync(candidate)) {
        return require(candidate);
      }
    } catch {
      // ignore
    }
    return null;
  }
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function measureBrowserVitals(targetUrl) {
  const empty = { lcpMs: 0, fcpMs: 0, cls: 0, tbtMs: 0, jsHeapMb: 0 };
  const pw = resolvePlaywrightCore();
  const executablePath = findChromeExecutable();
  if (!pw || !pw.chromium || !executablePath) {
    console.log('[Sandbox:Browser] Skipping Web Vitals (playwright-core or Chrome not available).');
    return empty;
  }

  let browser = null;
  try {
    browser = await pw.chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-background-networking',
        '--js-flags=--max-old-space-size=512',
      ],
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    await page.addInitScript(() => {
      window.__dsVitals = { lcp: 0, fcp: 0, cls: 0, tbt: 0 };
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__dsVitals.lcp = entry.startTime;
          }
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      } catch {}
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.name === 'first-contentful-paint') {
              window.__dsVitals.fcp = entry.startTime;
            }
          }
        }).observe({ type: 'paint', buffered: true });
      } catch {}
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) {
              window.__dsVitals.cls += entry.value || 0;
            }
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch {}
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.duration > 50) {
              window.__dsVitals.tbt += entry.duration - 50;
            }
          }
        }).observe({ type: 'longtask', buffered: true });
      } catch {}
    });

    await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(() =>
      page.goto(targetUrl, { waitUntil: 'load', timeout: 30000 })
    );
    await page.waitForTimeout(800);

    const vitals = await page.evaluate(() => window.__dsVitals || { lcp: 0, fcp: 0, cls: 0, tbt: 0 });
    let jsHeapMb = 0;
    try {
      const cdp = await context.newCDPSession(page);
      const perf = await cdp.send('Performance.getMetrics');
      const heapMetric = (perf.metrics || []).find((m) => m.name === 'JSHeapUsedSize');
      if (heapMetric && heapMetric.value > 0) {
        jsHeapMb = Number((heapMetric.value / (1024 * 1024)).toFixed(2));
      }
    } catch {
      // ignore CDP fallback
    }

    return {
      lcpMs: Math.round(vitals.lcp || 0),
      fcpMs: Math.round(vitals.fcp || 0),
      cls: Number((vitals.cls || 0).toFixed(4)),
      tbtMs: Math.round(vitals.tbt || 0),
      jsHeapMb,
    };
  } catch (err) {
    console.log('[Sandbox:Browser] Web Vitals collection error:', err.message);
    return empty;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

function httpProbe(urlStr, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total <= 65536) chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          ok: true,
          status: res.statusCode || 0,
          contentType: String(res.headers['content-type'] || '').split(';')[0].trim(),
          bytes: total,
        });
      });
    });
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, contentType: '', bytes: 0 });
    });
    req.on('error', () => {
      resolve({ ok: false, status: 0, contentType: '', bytes: 0 });
    });
  });
}

async function waitForAppEndpoint(hostPort, requestedPath, timeoutMs = 120000, containerName = '') {
  const candidatePaths =
    requestedPath && requestedPath !== 'auto'
      ? [requestedPath.startsWith('/') ? requestedPath : `/${requestedPath}`]
      : ['/health', '/api/health', '/healthz', '/ready', '/status', '/'];

  const deadline = Date.now() + timeoutMs;
  let lastSeenStatus = 0;

  while (Date.now() < deadline) {
    if (containerName) {
      const state = inspectContainerState(containerName);
      if (state.exists && !state.running) {
        if (state.oomKilled || state.exitCode === 137) {
          return {
            ready: false,
            oomKilled: true,
            reason: `Container OOM-Killed (exit ${state.exitCode}) during build or startup`,
            targetUrl: null,
            path: candidatePaths[0],
            status: 0,
            contentType: '',
            bytes: 0,
          };
        }
        return {
          ready: false,
          oomKilled: false,
          reason: `Container exited early (exit ${state.exitCode}) before opening port ${hostPort}`,
          targetUrl: null,
          path: candidatePaths[0],
          status: 0,
          contentType: '',
          bytes: 0,
        };
      }
    }

    for (const p of candidatePaths) {
      const target = `http://127.0.0.1:${hostPort}${p}`;
      const res = await httpProbe(target, 2000);
      if (res.ok) {
        lastSeenStatus = res.status;
        if (res.status >= 200 && res.status < 400) {
          return {
            ready: true,
            targetUrl: target,
            path: p,
            status: res.status,
            contentType: res.contentType,
            bytes: res.bytes,
          };
        }
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  if (lastSeenStatus > 0) {
    const fallbackPath = candidatePaths[candidatePaths.length - 1];
    return {
      ready: false,
      reason: `Server responded with HTTP ${lastSeenStatus} (expected 2xx/3xx). Specify a valid Test Path or health route.`,
      targetUrl: `http://127.0.0.1:${hostPort}${fallbackPath}`,
      path: fallbackPath,
      status: lastSeenStatus,
      contentType: '',
      bytes: 0,
    };
  }

  return {
    ready: false,
    reason: `Server did not open port ${hostPort} within ${Math.round(timeoutMs / 1000)}s.`,
    targetUrl: null,
    path: candidatePaths[0],
    status: 0,
    contentType: '',
    bytes: 0,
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
  platformOverride,
  runtimeEnvFile,
}) {
  const cleanDir = `/tmp/ab-src-${label}`;
  const netName = `ab-net-${label}`;
  const appContainer = `ab-app-${label}`;
  const imageTag = `ab-img-${label}:latest`;
  const sidecars = [];

  copyTreeWithoutGit(sourceDir, cleanDir);
  const spec = detectStack(cleanDir, {
    buildCommand,
    startCommand,
    port: appPort,
    platform: platformOverride,
  });
  const effectiveTestPath =
    testPath && testPath !== 'auto' ? testPath : spec.repoConfig?.testPath || 'auto';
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
      tryCmd('docker', [
        'run',
        '--rm',
        '-v',
        `${cleanDir}:/clean`,
        'alpine:latest',
        'sh',
        '-c',
        'rm -rf /clean/* /clean/.[!.]*',
      ]);
      fs.rmSync(cleanDir, { recursive: true, force: true });
    }
  };

  try {
    const isArtifactOrDesktop =
      spec.mode !== 'dockerfile' &&
      (spec.benchmarkMode === 'artifact' || spec.benchmarkMode === 'desktop');

    let sidecarReservedMb = 0;
    if (!isArtifactOrDesktop) {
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
        sidecarReservedMb += 512;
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
        sidecarReservedMb += 512;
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
        sidecarReservedMb += 256;
      }

      if (sidecars.length > 0) {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }

    const isHeavyBuild =
      isArtifactOrDesktop ||
      spec.stack.includes('nextjs') ||
      spec.stack.includes('rust') ||
      spec.stack.includes('java');
    const budget = computeResourceBudget(sidecarReservedMb, 0, isHeavyBuild);
    autoTuneTempWorkspaceConfigs(cleanDir, budget);
    console.log(`[Sandbox:${label}] Auto-tuned resource budget:`, JSON.stringify(budget));

    const runtimeCapEnvArgs = [
      '-e', `NODE_OPTIONS=--max-old-space-size=${budget.nodeHeapMb}`,
      '-e', 'UV_THREADPOOL_SIZE=2',
      '-e', 'NEXT_TELEMETRY_DISABLED=1',
      '-e', 'RAYON_NUM_THREADS=2',
      '-e', 'CARGO_BUILD_JOBS=2',
      '-e', `JAVA_TOOL_OPTIONS=-Xmx${budget.jvmHeapMb}m -XX:MaxMetaspaceSize=512m -XX:+UseContainerSupport`,
      '-e', `GRADLE_OPTS=-Dorg.gradle.jvmargs=-Xmx${budget.jvmHeapMb}m -Dorg.gradle.daemon=false -Dorg.gradle.workers.max=2 -Dorg.gradle.parallel=false`,
      '-e', `MAVEN_OPTS=-Xmx${budget.jvmHeapMb}m`,
      '-e', `DART_VM_OPTIONS=--old_gen_heap_size=${budget.dartHeapMb}`,
      '-e', `GOMEMLIMIT=${budget.goMemLimitMb}MiB`,
      '-e', 'WEB_CONCURRENCY=1',
      '-e', 'OMP_NUM_THREADS=2',
      '-e', 'OPENBLAS_NUM_THREADS=2',
      '-e', 'MKL_NUM_THREADS=2',
    ];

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
      ...runtimeCapEnvArgs,
    ];

    tryCmd('docker', ['rm', '-f', appContainer]);

    const securityFlags = [
      '--cap-drop=ALL',
      '--cap-add=CHOWN',
      '--cap-add=DAC_OVERRIDE',
      '--cap-add=SETGID',
      '--cap-add=SETUID',
      '--security-opt=no-new-privileges',
      '--pids-limit=512',
      `--memory=${budget.containerMemMb}m`,
      '--cpus=2',
    ];

    const hasEnvFile = Boolean(runtimeEnvFile && fs.existsSync(runtimeEnvFile));
    const envFileFlags = hasEnvFile ? ['--env-file', runtimeEnvFile] : [];
    const workDirAbs = path.join(cleanDir, spec.relDir || '.');

    // Non-HTTP path: Mobile (Flutter / RN / Expo / Android), Desktop (Electron / Tauri), Libraries
    if (spec.mode !== 'dockerfile' && (spec.benchmarkMode === 'artifact' || spec.benchmarkMode === 'desktop')) {
      const workSubdir = spec.relDir && spec.relDir !== '.' ? `/app/${spec.relDir}` : '/app';
      const postBuildCmd = spec.startCmd ? spec.startCmd : 'true';
      const innerScript = `set -e\ncd "${workSubdir}"\n${spec.buildCmd || 'true'}\necho "__AB_BUILD_DONE__"\n${postBuildCmd}`;
      const containerLaunchMs = Date.now();

      runCmd('docker', [
        'run',
        '-d',
        '--name',
        appContainer,
        ...securityFlags,
        '-v',
        `${cleanDir}:/app`,
        '-e',
        'CI=true',
        ...runtimeCapEnvArgs,
        ...envFileFlags,
        spec.image,
        'sh',
        '-c',
        innerScript,
      ]);

      const memSamples = [];
      const cpuSamples = [];
      const statsTimer = setInterval(async () => {
        const sample = await sampleDockerStatsAsync(appContainer);
        if (sample) {
          if (sample.memMb > 0) memSamples.push(sample.memMb);
          cpuSamples.push(sample.cpuPct);
        }
      }, 1500);

      let exitCode = 1;
      try {
        const waitRes = await spawnCaptureAsync('docker', ['wait', appContainer], 480000);
        exitCode = Number(waitRes.stdout.trim());
      } catch (waitErr) {
        const state = inspectContainerState(appContainer);
        clearInterval(statsTimer);
        return {
          ok: false,
          stack: spec.stack,
          platform: spec.platform,
          benchmarkMode: spec.benchmarkMode,
          testPath: 'build',
          repoConfig: spec.repoConfig || {},
          reason:
            state.oomKilled || state.exitCode === 137
              ? `[${label}] Container OOM-Killed (exceeded ${budget.containerMemMb}MB cap during ${spec.stack} build)`
              : `[${label}] ${waitErr.message}`,
        };
      } finally {
        clearInterval(statsTimer);
      }

      const endTimestampMs = Date.now();
      if (exitCode !== 0) {
        const state = inspectContainerState(appContainer);
        const logs = tryCmd('docker', ['logs', '--tail', '50', appContainer]) || '';
        console.error(`[Sandbox:${label}] Artifact/Desktop build failed:\n${logs}`);
        const oomNote =
          state.oomKilled || exitCode === 137
            ? `Container OOM-Killed (exceeded ${budget.containerMemMb}MB cap)`
            : `${spec.stack} build/test exited with code ${exitCode}`;
        return {
          ok: false,
          stack: spec.stack,
          platform: spec.platform,
          benchmarkMode: spec.benchmarkMode,
          testPath: 'build',
          repoConfig: spec.repoConfig || {},
          reason: `[${label}] ${oomNote}`,
        };
      }

      let buildTimeMs = endTimestampMs - containerLaunchMs;
      let bootTimeMs = 0;
      const tsLogs = tryCmd('docker', ['logs', '--timestamps', appContainer]) || '';
      const markerLine = tsLogs.split('\n').find((l) => l.includes('__AB_BUILD_DONE__'));
      if (markerLine) {
        const markerMs = Date.parse(markerLine.split(' ')[0]);
        if (!Number.isNaN(markerMs)) {
          buildTimeMs = Math.max(0, markerMs - containerLaunchMs);
          bootTimeMs = spec.startCmd ? Math.max(0, endTimestampMs - markerMs) : 0;
        }
      }

      const bundleSizeKb = computeStaticBundleKb(workDirAbs);
      const artifactSizeKb = computeArtifactSizeKb(workDirAbs, spec.artifactDirs);
      const peakMemoryMb = memSamples.length > 0 ? Math.max(...memSamples) : 0;
      const avgCpuPercent =
        cpuSamples.length > 0
          ? Number((cpuSamples.reduce((a, b) => a + b, 0) / cpuSamples.length).toFixed(1))
          : 0;

      const artifactResult = {
        __driftseekExtra: {
          buildTimeMs,
          bootTimeMs,
          peakMemoryMb,
          avgCpuPercent,
          bundleSizeKb,
          artifactSizeKb,
          lcpMs: 0,
          fcpMs: 0,
          cls: 0,
          tbtMs: 0,
          jsHeapMb: 0,
          contractStatus: 200,
          contractContentType: 'application/octet-stream',
          contractBytes: artifactSizeKb * 1024,
        },
      };

      fs.writeFileSync(outputPath, JSON.stringify(artifactResult), 'utf8');
      return {
        ok: true,
        stack: spec.stack,
        platform: spec.platform,
        benchmarkMode: spec.benchmarkMode,
        testPath: 'build',
        repoConfig: spec.repoConfig || {},
      };
    }

    let buildTimeMs = 0;
    const containerLaunchMs = Date.now();

    if (spec.mode === 'dockerfile') {
      const buildStart = Date.now();
      runCmd('docker', [
        'build',
        '--build-arg', `NODE_OPTIONS=--max-old-space-size=${budget.nodeHeapMb}`,
        '--build-arg', 'CARGO_BUILD_JOBS=2',
        '--build-arg', 'RAYON_NUM_THREADS=2',
        '-t',
        imageTag,
        spec.dockerfileContext,
      ]);
      buildTimeMs = Date.now() - buildStart;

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
      const innerScript = `set -e\ncd "${workSubdir}"\n${spec.buildCmd}\necho "__AB_BUILD_DONE__"\nexec sh -c ${JSON.stringify(spec.startCmd)}`;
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

    const readiness = await waitForAppEndpoint(hostPort, effectiveTestPath, 180000, appContainer);
    const readyTimestampMs = Date.now();

    if (!readiness.ready) {
      const state = inspectContainerState(appContainer);
      const logs = tryCmd('docker', ['logs', '--tail', '40', appContainer]) || '';
      console.error(`[Sandbox:${label}] Container logs:\n${logs}`);
      const reason =
        readiness.oomKilled || state.oomKilled || state.exitCode === 137
          ? `[${label}] Container OOM-Killed (exceeded ${budget.containerMemMb}MB cap during startup)`
          : `[${label}] ${readiness.reason}`;
      return {
        ok: false,
        stack: spec.stack,
        platform: spec.platform,
        benchmarkMode: spec.benchmarkMode,
        testPath: readiness.path,
        repoConfig: spec.repoConfig || {},
        reason,
      };
    }

    // Separate build duration vs container cold-start boot duration cleanly
    let bootTimeMs = readyTimestampMs - containerLaunchMs;
    if (spec.mode !== 'dockerfile') {
      const tsLogs = tryCmd('docker', ['logs', '--timestamps', appContainer]) || '';
      const markerLine = tsLogs
        .split('\n')
        .find((l) => l.includes('__AB_BUILD_DONE__'));
      if (markerLine) {
        const markerIso = markerLine.split(' ')[0];
        const markerMs = Date.parse(markerIso);
        if (!Number.isNaN(markerMs)) {
          buildTimeMs = Math.max(0, markerMs - containerLaunchMs);
          bootTimeMs = Math.max(0, readyTimestampMs - markerMs);
        }
      }
    }

    const bundleSizeKb = computeStaticBundleKb(workDirAbs);
    const artifactSizeKb = bundleSizeKb;

    console.log(`[Sandbox:${label}] Warm-up on ${readiness.targetUrl} (boot=${bootTimeMs}ms)`);
    await spawnCaptureAsync('autocannon', ['-c', '10', '-d', '5', readiness.targetUrl]);

    const browserVitals =
      spec.benchmarkMode === 'browser'
        ? await measureBrowserVitals(readiness.targetUrl)
        : { lcpMs: 0, fcpMs: 0, cls: 0, tbtMs: 0, jsHeapMb: 0 };

    // Sample container RAM & CPU continuously while running the load test
    const memSamples = [];
    const cpuSamples = [];
    const statsTimer = setInterval(async () => {
      const sample = await sampleDockerStatsAsync(appContainer);
      if (sample) {
        if (sample.memMb > 0) memSamples.push(sample.memMb);
        cpuSamples.push(sample.cpuPct);
      }
    }, 1500);

    console.log(`[Sandbox:${label}] Benchmarking ${readiness.targetUrl}`);
    let benchJsonStr = '';
    try {
      const res = await spawnCaptureAsync(
        'autocannon',
        ['-c', '50', '-d', '20', '-j', readiness.targetUrl],
        60000
      );
      benchJsonStr = res.stdout;
    } catch (benchErr) {
      const state = inspectContainerState(appContainer);
      if (state.oomKilled || state.exitCode === 137) {
        throw new Error(
          `Container OOM-Killed under 50-connection load test (exceeded ${budget.containerMemMb}MB memory limit)`
        );
      }
      throw benchErr;
    } finally {
      clearInterval(statsTimer);
    }

    const parsedBench = JSON.parse(benchJsonStr);
    const peakMemoryMb = memSamples.length > 0 ? Math.max(...memSamples) : 0;
    const avgCpuPercent =
      cpuSamples.length > 0
        ? Number((cpuSamples.reduce((a, b) => a + b, 0) / cpuSamples.length).toFixed(1))
        : 0;

    parsedBench.__driftseekExtra = {
      buildTimeMs,
      bootTimeMs,
      peakMemoryMb,
      avgCpuPercent,
      bundleSizeKb,
      artifactSizeKb,
      ...browserVitals,
      contractStatus: readiness.status,
      contractContentType: readiness.contentType,
      contractBytes: readiness.bytes,
    };

    fs.writeFileSync(outputPath, JSON.stringify(parsedBench), 'utf8');

    return {
      ok: true,
      stack: spec.stack,
      platform: spec.platform,
      benchmarkMode: spec.benchmarkMode,
      testPath: readiness.path,
      repoConfig: spec.repoConfig || {},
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
  const platformOverride = (process.env.PLATFORM_OVERRIDE || '').trim();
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
    platform: 'web-backend',
    benchmarkMode: 'http',
    testPath: '/',
    repoConfig: {},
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
      platformOverride,
      runtimeEnvFile,
    });
    meta.detectedStack = baseRes.stack || meta.detectedStack;
    meta.platform = baseRes.platform || meta.platform;
    meta.benchmarkMode = baseRes.benchmarkMode || meta.benchmarkMode;
    meta.testPath = baseRes.testPath || meta.testPath;
    meta.repoConfig = baseRes.repoConfig || {};
    if (baseRes.repoConfig?.gateMode && !process.env.GATE_MODE) {
      meta.gateMode = baseRes.repoConfig.gateMode;
    }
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
      testPath: meta.testPath || testPath,
      appPort,
      platformOverride,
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

if (require.main === module) {
  main();
}

module.exports = { computeResourceBudget, autoTuneTempWorkspaceConfigs, inspectContainerState };
