/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('fs');
const path = require('path');

function fileExists(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function dirExists(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readTextSafe(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

function readJsonSafe(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function parseDockerfilePort(dockerfileContent) {
  const match = dockerfileContent.match(/^\s*EXPOSE\s+(\d+)/im);
  return match ? Number(match[1]) : null;
}

function detectDbServices(dir, composeContent) {
  const blobs = [composeContent || ''];
  for (const fname of [
    'package.json',
    'requirements.txt',
    'pyproject.toml',
    'go.mod',
    'Cargo.toml',
    'pom.xml',
    'build.gradle',
  ]) {
    blobs.push(readTextSafe(path.join(dir, fname)));
  }
  const combined = blobs.join('\n').toLowerCase();
  return {
    needsMongo: /\b(mongoose|mongodb|pymongo|motor|mongo-driver|mongo:)\b/.test(combined),
    needsPostgres: /\b(psycopg|asyncpg|pg|prisma|typeorm|sequelize|sqlalchemy|postgres|gorm\.io\/driver\/postgres)\b/.test(
      combined
    ),
    needsRedis: /\b(ioredis|redis|aioredis|go-redis|bullmq)\b/.test(combined),
  };
}

function dirHasManifest(dir) {
  return (
    fileExists(path.join(dir, 'Dockerfile')) ||
    fileExists(path.join(dir, 'package.json')) ||
    fileExists(path.join(dir, 'pubspec.yaml')) ||
    fileExists(path.join(dir, 'requirements.txt')) ||
    fileExists(path.join(dir, 'pyproject.toml')) ||
    fileExists(path.join(dir, 'go.mod')) ||
    fileExists(path.join(dir, 'Cargo.toml')) ||
    fileExists(path.join(dir, 'pom.xml')) ||
    fileExists(path.join(dir, 'build.gradle')) ||
    fileExists(path.join(dir, 'build.gradle.kts'))
  );
}

function resolveAppDir(repoDir, preferredPlatform = 'auto') {
  if (preferredPlatform === 'web-frontend') {
    for (const sub of ['client', 'frontend', 'web', 'apps/web', 'packages/web']) {
      const candidate = path.join(repoDir, sub);
      if (dirExists(candidate) && dirHasManifest(candidate)) {
        return { appDir: candidate, relDir: sub };
      }
    }
  } else if (preferredPlatform === 'mobile') {
    for (const sub of ['mobile', 'apps/mobile', 'packages/mobile']) {
      const candidate = path.join(repoDir, sub);
      if (dirExists(candidate) && dirHasManifest(candidate)) {
        return { appDir: candidate, relDir: sub };
      }
    }
    if (!dirHasManifest(repoDir) && dirExists(path.join(repoDir, 'android')) && dirHasManifest(path.join(repoDir, 'android'))) {
      return { appDir: path.join(repoDir, 'android'), relDir: 'android' };
    }
  } else if (preferredPlatform === 'desktop') {
    for (const sub of ['desktop', 'electron', 'apps/desktop']) {
      const candidate = path.join(repoDir, sub);
      if (dirExists(candidate) && dirHasManifest(candidate)) {
        return { appDir: candidate, relDir: sub };
      }
    }
  } else if (preferredPlatform === 'web-backend') {
    for (const sub of ['server', 'backend', 'api', 'services/api', 'packages/api']) {
      const candidate = path.join(repoDir, sub);
      if (dirExists(candidate) && dirHasManifest(candidate)) {
        return { appDir: candidate, relDir: sub };
      }
    }
  }

  if (dirHasManifest(repoDir)) {
    return { appDir: repoDir, relDir: '.' };
  }

  for (const sub of ['server', 'backend', 'api', 'app', 'client', 'frontend', 'mobile', 'services/api', 'packages/api']) {
    const candidate = path.join(repoDir, sub);
    if (dirExists(candidate)) {
      return { appDir: candidate, relDir: sub };
    }
  }

  return { appDir: repoDir, relDir: '.' };
}

function detectNodeConfig(appDir, relDir, portOverride, preferredPlatform = 'auto') {
  const pkg = readJsonSafe(path.join(appDir, 'package.json'));
  if (!pkg) return null;

  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const scripts = pkg.scripts || {};
  const isBun =
    fileExists(path.join(appDir, 'bun.lockb')) || fileExists(path.join(appDir, 'bun.lock'));
  const isPnpm = fileExists(path.join(appDir, 'pnpm-lock.yaml'));
  const isYarn = fileExists(path.join(appDir, 'yarn.lock'));

  const pm = isBun ? 'bun' : isPnpm ? 'pnpm' : isYarn ? 'yarn' : 'npm';
  const image = isBun ? 'oven/bun:1-alpine' : 'node:22-alpine';

  const setupPrefix =
    isPnpm || isYarn ? 'corepack enable >/dev/null 2>&1 || true && ' : '';
  const installCmd =
    pm === 'bun'
      ? 'bun install'
      : pm === 'pnpm'
        ? `${setupPrefix}pnpm install --no-frozen-lockfile`
        : pm === 'yarn'
          ? `${setupPrefix}yarn install`
          : 'npm install --legacy-peer-deps';

  const runPrefix = pm === 'npm' ? 'npm run' : pm;

  // Allow explicit platform selection to target web-frontend or web-backend in hybrid/desktop repos
  if (preferredPlatform !== 'web-frontend' && preferredPlatform !== 'web-backend') {
    // Detect Mobile Cross-Platform (Expo / React Native) & Desktop (Electron / Tauri) BEFORE web servers
    if (deps.expo) {
      return {
        stack: `mobile-expo (${pm})`,
        platform: 'mobile',
        benchmarkMode: 'artifact',
        image: 'node:22-alpine',
        port: 0,
        buildCmd: `${installCmd} && npx expo export --platform android --output-dir dist`,
        startCmd: '',
        artifactDirs: ['dist'],
      };
    }

    if (deps['react-native']) {
      return {
        stack: `mobile-react-native (${pm})`,
        platform: 'mobile',
        benchmarkMode: 'artifact',
        image: 'node:22-alpine',
        port: 0,
        buildCmd: `${installCmd} && mkdir -p dist && (npx react-native bundle --platform android --dev false --entry-file index.js --bundle-output dist/index.android.bundle --assets-dest dist || ${runPrefix} build --if-present || true)`,
        startCmd: scripts.test ? `${pm} test -- --watchAll=false || true` : '',
        artifactDirs: ['dist', 'android/app/build/outputs'],
      };
    }

    if (deps.electron) {
      return {
        stack: `desktop-electron (${pm})`,
        platform: 'desktop',
        benchmarkMode: 'desktop',
        image: 'node:22-bookworm-slim',
        port: 0,
        buildCmd: `${installCmd}${scripts.build ? ` && ${runPrefix} build` : ''}`,
        startCmd: scripts.test ? `${pm} test || true` : '',
        artifactDirs: ['dist', 'out', 'release', 'build'],
      };
    }

    if (
      dirExists(path.join(appDir, 'src-tauri')) ||
      Boolean(deps['@tauri-apps/api'] || deps['@tauri-apps/cli'])
    ) {
      return {
        stack: `desktop-tauri (${pm})`,
        platform: 'desktop',
        benchmarkMode: 'artifact',
        image: 'node:22-bookworm-slim',
        port: 0,
        buildCmd: `${installCmd}${scripts.build ? ` && ${runPrefix} build` : ''}`,
        startCmd: '',
        artifactDirs: ['dist', 'build', 'src-tauri/target/release'],
      };
    }
  }

  const hasNext = Boolean(deps.next);
  const hasViteOrCra = Boolean(deps.vite || deps['react-scripts']);
  const hasServerFw = Boolean(
    deps.express ||
      deps.fastify ||
      deps['@nestjs/core'] ||
      deps.koa ||
      deps.hono ||
      deps['@hapi/hapi']
  );

  // Choose sensible default port
  const isSubBackend = relDir === 'server' || relDir === 'backend' || relDir === 'api';
  const defaultPort = portOverride || (isSubBackend ? 5000 : 3000);

  if (hasNext) {
    return {
      stack: `node-nextjs (${pm})`,
      platform: 'web-frontend',
      benchmarkMode: 'browser',
      image,
      port: defaultPort,
      buildCmd: `${installCmd} && ${runPrefix} build`,
      startCmd:
        pm === 'npm'
          ? `npx next start -p ${defaultPort} -H 0.0.0.0`
          : `${pm} run start -- -p ${defaultPort}`,
    };
  }

  if (hasViteOrCra && !hasServerFw && !scripts.start?.includes('node')) {
    const outDir = dirExists(path.join(appDir, 'build')) || deps['react-scripts'] ? 'build' : 'dist';
    return {
      stack: `node-spa (${pm})`,
      platform: 'web-frontend',
      benchmarkMode: 'browser',
      image: 'node:22-alpine',
      port: defaultPort,
      buildCmd: `${installCmd} && ${scripts.build ? `${runPrefix} build` : 'true'} && npm install -g serve`,
      startCmd: `serve -s ${outDir} -l ${defaultPort}`,
    };
  }

  const buildStep = scripts.build ? ` && ${runPrefix} build` : '';
  let startCmd = '';
  if (scripts.start) {
    // Avoid nodemon watch restarts during benchmarks if dist entry exists
    if (/nodemon/i.test(scripts.start) && fileExists(path.join(appDir, 'dist/index.js'))) {
      startCmd = 'node dist/index.js';
    } else if (/nodemon/i.test(scripts.start) && fileExists(path.join(appDir, 'server.js'))) {
      startCmd = 'node server.js';
    } else {
      startCmd = pm === 'npm' ? 'npm start' : `${pm} start`;
    }
  } else if (typeof pkg.main === 'string' && fileExists(path.join(appDir, pkg.main))) {
    startCmd = `${pm === 'bun' ? 'bun' : 'node'} ${pkg.main}`;
  } else {
    for (const candidate of ['dist/server.js', 'dist/index.js', 'server.js', 'index.js', 'app.js']) {
      if (fileExists(path.join(appDir, candidate))) {
        startCmd = `node ${candidate}`;
        break;
      }
    }
  }

  if (!startCmd) {
    startCmd = `${pm === 'npm' ? 'npm start' : `${pm} start`}`;
  }

  return {
    stack: `node-server (${pm})`,
    image,
    port: defaultPort,
    buildCmd: `${installCmd}${buildStep}`,
    startCmd,
  };
}

function detectPythonConfig(appDir, portOverride) {
  const reqText = readTextSafe(path.join(appDir, 'requirements.txt'));
  const pyprojectText = readTextSafe(path.join(appDir, 'pyproject.toml'));
  const hasPipfile = fileExists(path.join(appDir, 'Pipfile'));
  if (!reqText && !pyprojectText && !hasPipfile) return null;

  const combined = `${reqText}\n${pyprojectText}`.toLowerCase();
  const hasReqs = fileExists(path.join(appDir, 'requirements.txt'));
  const installCmd = hasReqs
    ? 'pip install --no-cache-dir -r requirements.txt'
    : 'pip install --no-cache-dir .';

  if (/\b(fastapi|starlette|uvicorn)\b/.test(combined)) {
    const port = portOverride || 8000;
    const entryCandidates = [
      ['main.py', 'main:app'],
      ['app.py', 'app:app'],
      ['server.py', 'server:app'],
      ['app/main.py', 'app.main:app'],
      ['src/main.py', 'src.main:app'],
    ];
    let moduleRef = 'main:app';
    for (const [f, mod] of entryCandidates) {
      if (fileExists(path.join(appDir, f))) {
        moduleRef = mod;
        break;
      }
    }
    return {
      stack: 'python-fastapi',
      image: 'python:3.12-slim',
      port,
      buildCmd: `${installCmd} && pip install --no-cache-dir uvicorn`,
      startCmd: `uvicorn ${moduleRef} --host 0.0.0.0 --port ${port}`,
    };
  }

  if (fileExists(path.join(appDir, 'manage.py')) || /\bdjango\b/.test(combined)) {
    const port = portOverride || 8000;
    return {
      stack: 'python-django',
      image: 'python:3.12-slim',
      port,
      buildCmd: `${installCmd} && python manage.py migrate --noinput || true`,
      startCmd: `python manage.py runserver 0.0.0.0:${port}`,
    };
  }

  if (/\bflask\b/.test(combined)) {
    const port = portOverride || 5000;
    const flaskFile = ['app.py', 'wsgi.py', 'main.py', 'server.py'].find((f) =>
      fileExists(path.join(appDir, f))
    );
    return {
      stack: 'python-flask',
      image: 'python:3.12-slim',
      port,
      buildCmd: installCmd,
      startCmd: flaskFile
        ? `flask --app ${flaskFile} run --host 0.0.0.0 --port ${port}`
        : `flask run --host 0.0.0.0 --port ${port}`,
    };
  }

  const pyEntry = ['main.py', 'app.py', 'server.py'].find((f) => fileExists(path.join(appDir, f)));
  return {
    stack: 'python-generic',
    image: 'python:3.12-slim',
    port: portOverride || 8000,
    buildCmd: installCmd,
    startCmd: pyEntry ? `python ${pyEntry}` : 'python main.py',
  };
}

function detectGoConfig(appDir, portOverride) {
  if (!fileExists(path.join(appDir, 'go.mod'))) return null;
  const port = portOverride || 8080;

  let buildTarget = './...';
  if (fileExists(path.join(appDir, 'main.go'))) {
    buildTarget = '.';
  } else if (dirExists(path.join(appDir, 'cmd'))) {
    const cmds = fs.readdirSync(path.join(appDir, 'cmd'));
    const preferred =
      cmds.find((d) => /api|server|web|app/i.test(d)) || cmds[0];
    if (preferred) buildTarget = `./cmd/${preferred}`;
  }

  return {
    stack: 'go',
    image: 'golang:1.23-alpine',
    port,
    buildCmd: `CGO_ENABLED=0 go build -o /tmp/app-bin ${buildTarget}`,
    startCmd: '/tmp/app-bin',
  };
}

function detectRustConfig(appDir, portOverride) {
  if (!fileExists(path.join(appDir, 'Cargo.toml'))) return null;
  const port = portOverride || 8080;
  return {
    stack: 'rust',
    image: 'rust:1.83-slim',
    port,
    buildCmd: 'cargo build --release',
    startCmd:
      'BIN=$(find target/release -maxdepth 1 -type f -executable ! -name "*.so" ! -name "*.d" | head -n 1) && exec "$BIN"',
  };
}

function detectFlutterConfig(appDir, preferredPlatform = 'auto', portOverride = null) {
  const pubspec = readTextSafe(path.join(appDir, 'pubspec.yaml'));
  if (!pubspec || !/\b(flutter:|sdk:\s*flutter)\b/i.test(pubspec)) return null;
  const hasTests = dirExists(path.join(appDir, 'test'));
  const hasWebDir = dirExists(path.join(appDir, 'web'));
  const hasAndroidDir = dirExists(path.join(appDir, 'android'));

  if (preferredPlatform === 'web-frontend' && hasWebDir) {
    const port = portOverride || 3000;
    return {
      stack: 'mobile-flutter-web',
      platform: 'web-frontend',
      benchmarkMode: 'browser',
      image: 'ghcr.io/cirruslabs/flutter:stable',
      port,
      buildCmd: 'flutter pub get && flutter build web --release',
      startCmd: `python3 -m http.server ${port} --directory build/web`,
      artifactDirs: ['build/web'],
    };
  }

  if ((preferredPlatform === 'mobile' || preferredPlatform === 'auto') && hasAndroidDir) {
    return {
      stack: 'mobile-flutter',
      platform: 'mobile',
      benchmarkMode: 'artifact',
      image: 'ghcr.io/cirruslabs/flutter:stable',
      port: 0,
      buildCmd: 'flutter pub get && flutter build apk --debug --no-tree-shake-icons',
      startCmd: hasTests ? 'flutter test' : '',
      artifactDirs: ['build/app/outputs/flutter-apk', 'build/web', 'build'],
    };
  }

  return {
    stack: 'mobile-flutter',
    platform: 'mobile',
    benchmarkMode: 'artifact',
    image: 'ghcr.io/cirruslabs/flutter:stable',
    port: 0,
    buildCmd: 'flutter pub get && flutter build web --release',
    startCmd: hasTests ? 'flutter test' : '',
    artifactDirs: ['build/web', 'build'],
  };
}

function detectJavaConfig(appDir, portOverride) {
  const port = portOverride || 8080;
  if (fileExists(path.join(appDir, 'pom.xml'))) {
    return {
      stack: 'java-maven',
      platform: 'web-backend',
      benchmarkMode: 'http',
      image: 'maven:3.9-eclipse-temurin-21-alpine',
      port,
      buildCmd: 'mvn -B -DskipTests package',
      startCmd: 'JAR=$(ls target/*.jar | grep -v "original-" | head -n 1) && java -jar "$JAR"',
    };
  }
  if (
    fileExists(path.join(appDir, 'build.gradle')) ||
    fileExists(path.join(appDir, 'build.gradle.kts'))
  ) {
    const gradleBlob = [
      readTextSafe(path.join(appDir, 'build.gradle')),
      readTextSafe(path.join(appDir, 'build.gradle.kts')),
      readTextSafe(path.join(appDir, 'app', 'build.gradle')),
      readTextSafe(path.join(appDir, 'app', 'build.gradle.kts')),
    ].join('\n');
    const isAndroid =
      /com\.android\.(application|library)/i.test(gradleBlob) ||
      fileExists(path.join(appDir, 'app', 'src', 'main', 'AndroidManifest.xml'));

    if (isAndroid) {
      return {
        stack: 'mobile-android',
        platform: 'mobile',
        benchmarkMode: 'artifact',
        image: 'ghcr.io/cirruslabs/flutter:stable',
        port: 0,
        buildCmd: 'chmod +x gradlew 2>/dev/null || true && (./gradlew assembleDebug --no-daemon || gradle assembleDebug --no-daemon)',
        startCmd: '',
        artifactDirs: ['app/build/outputs/apk', 'build/outputs/apk'],
      };
    }

    return {
      stack: 'java-gradle',
      platform: 'web-backend',
      benchmarkMode: 'http',
      image: 'gradle:8.10-jdk21-alpine',
      port,
      buildCmd: 'gradle --no-daemon build -x test',
      startCmd: 'JAR=$(ls build/libs/*.jar | grep -v "plain" | head -n 1) && java -jar "$JAR"',
    };
  }
  return null;
}

const SAFE_CMD_RE = /^[a-zA-Z0-9\s._:/=@-]+$/;
const SAFE_PATH_RE = /^\/[a-zA-Z0-9_./?=&-]*$/;

/**
 * Parses optional `.driftseek.yml` / `.driftseek.yaml` from a repo root with zero external deps
 * and strict allowlist validation (never parses or executes secret env blocks).
 */
function parseRepoConfig(repoDir) {
  const raw =
    readTextSafe(path.join(repoDir, '.driftseek.yml')) ||
    readTextSafe(path.join(repoDir, '.driftseek.yaml'));
  if (!raw) return {};

  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim().toLowerCase();
    let val = trimmed.slice(colon + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim();
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
    }
    if (!val) continue;

    if (key === 'test_path' && SAFE_PATH_RE.test(val)) out.testPath = val;
    else if (key === 'port' && /^\d{1,5}$/.test(val)) {
      const p = Number(val);
      if (p >= 1 && p <= 65535) out.port = p;
    } else if (key === 'gate_mode' && (val === 'regression-guard' || val === 'strict-speedup')) {
      out.gateMode = val;
    } else if (key === 'build_command' && SAFE_CMD_RE.test(val)) {
      out.buildCommand = val;
    } else if (key === 'start_command' && SAFE_CMD_RE.test(val)) {
      out.startCommand = val;
    } else if (key === 'max_memory_delta_percent' && Number.isFinite(Number(val))) {
      out.maxMemoryDeltaPercent = Math.max(5, Math.min(200, Number(val)));
    } else if (key === 'max_p99_delta_percent' && Number.isFinite(Number(val))) {
      out.maxP99DeltaPercent = Math.max(1, Math.min(200, Number(val)));
    } else if (
      key === 'platform' &&
      ['auto', 'web-backend', 'web-frontend', 'mobile', 'desktop', 'library'].includes(val)
    ) {
      out.platform = val;
    } else if (key === 'max_artifact_delta_percent' && Number.isFinite(Number(val))) {
      out.maxArtifactDeltaPercent = Math.max(1, Math.min(200, Number(val)));
    } else if (key === 'max_lcp_delta_percent' && Number.isFinite(Number(val))) {
      out.maxLcpDeltaPercent = Math.max(5, Math.min(200, Number(val)));
    }
  }
  return out;
}

/**
 * Inspects a checked-out repo statically and returns isolated container runtime config.
 */
function detectStack(repoDir, overrides = {}) {
  const repoCfg = parseRepoConfig(repoDir);
  const customBuild = (overrides.buildCommand || repoCfg.buildCommand || '').trim();
  const customStart = (overrides.startCommand || repoCfg.startCommand || '').trim();
  const preferredPlatform =
    overrides.platform && overrides.platform !== 'auto'
      ? String(overrides.platform).trim()
      : repoCfg.platform && repoCfg.platform !== 'auto'
        ? repoCfg.platform
        : 'auto';
  const portOverride = overrides.port
    ? Number(overrides.port)
    : repoCfg.port
      ? Number(repoCfg.port)
      : null;

  // Check folder matching selected platform first (cross-native / monorepos)
  let { appDir, relDir } = resolveAppDir(repoDir, preferredPlatform);
  if (preferredPlatform === 'auto') {
    if (relDir === '.' && dirExists(path.join(repoDir, 'server')) && dirExists(path.join(repoDir, 'client'))) {
      appDir = path.join(repoDir, 'server');
      relDir = 'server';
    } else if (
      relDir === '.' &&
      dirExists(path.join(repoDir, 'backend')) &&
      dirExists(path.join(repoDir, 'frontend'))
    ) {
      appDir = path.join(repoDir, 'backend');
      relDir = 'backend';
    }
  }

  const composeContent =
    readTextSafe(path.join(repoDir, 'docker-compose.yml')) ||
    readTextSafe(path.join(repoDir, 'docker-compose.yaml')) ||
    readTextSafe(path.join(repoDir, 'compose.yml'));

  const dbServices = detectDbServices(appDir, composeContent);
  // Also scan repo root for DB deps if appDir is a subdir
  if (appDir !== repoDir) {
    const rootDb = detectDbServices(repoDir, composeContent);
    dbServices.needsMongo = dbServices.needsMongo || rootDb.needsMongo;
    dbServices.needsPostgres = dbServices.needsPostgres || rootDb.needsPostgres;
    dbServices.needsRedis = dbServices.needsRedis || rootDb.needsRedis;
  }

  // Prefer Dockerfile when present unless user chose an explicit non-container target folder (mobile/desktop)
  const allowRootDockerfile =
    preferredPlatform === 'auto' ||
    preferredPlatform === 'web-backend' ||
    preferredPlatform === 'web-frontend';
  const dockerfilePath = fileExists(path.join(appDir, 'Dockerfile'))
    ? path.join(appDir, 'Dockerfile')
    : allowRootDockerfile && fileExists(path.join(repoDir, 'Dockerfile'))
      ? path.join(repoDir, 'Dockerfile')
      : null;

  if (dockerfilePath && !customBuild && !customStart) {
    const dfContent = readTextSafe(dockerfilePath);
    const exposedPort = portOverride || parseDockerfilePort(dfContent) || 3000;
    const cfgPlatform = preferredPlatform !== 'auto' ? preferredPlatform : 'web-backend';
    return {
      mode: 'dockerfile',
      stack: 'dockerfile',
      platform: cfgPlatform,
      benchmarkMode:
        cfgPlatform === 'web-frontend'
          ? 'browser'
          : cfgPlatform === 'mobile' || cfgPlatform === 'library'
            ? 'artifact'
            : cfgPlatform === 'desktop'
              ? 'desktop'
              : 'http',
      dockerfileContext: path.dirname(dockerfilePath),
      relDir: path.relative(repoDir, path.dirname(dockerfilePath)) || '.',
      image: null,
      port: exposedPort,
      buildCmd: '',
      startCmd: '',
      artifactDirs: [],
      dbServices,
      repoConfig: repoCfg,
    };
  }

  const detected =
    detectFlutterConfig(appDir, preferredPlatform, portOverride) ||
    detectNodeConfig(appDir, relDir, portOverride, preferredPlatform) ||
    detectPythonConfig(appDir, portOverride) ||
    detectGoConfig(appDir, portOverride) ||
    detectRustConfig(appDir, portOverride) ||
    detectJavaConfig(appDir, portOverride) || {
      stack: 'custom-generic',
      platform: 'web-backend',
      benchmarkMode: 'http',
      image: 'node:22-alpine',
      port: portOverride || 3000,
      buildCmd: 'npm install --legacy-peer-deps && npm run build --if-present',
      startCmd: 'npm start',
    };

  const resolvedPlatform =
    preferredPlatform !== 'auto'
      ? preferredPlatform
      : detected.platform || 'web-backend';
  const resolvedBenchmarkMode =
    resolvedPlatform === 'library'
      ? 'artifact'
      : resolvedPlatform === 'mobile'
        ? 'artifact'
        : resolvedPlatform === 'desktop'
          ? detected.benchmarkMode || 'desktop'
          : resolvedPlatform === 'web-frontend'
            ? 'browser'
            : detected.benchmarkMode || 'http';

  return {
    mode: 'runtime',
    stack: detected.stack,
    platform: resolvedPlatform,
    benchmarkMode: resolvedBenchmarkMode,
    relDir,
    workDir: appDir,
    image: detected.image,
    port: portOverride || detected.port,
    buildCmd: customBuild || detected.buildCmd,
    startCmd: customStart || detected.startCmd,
    artifactDirs: detected.artifactDirs || ['dist', 'build'],
    dbServices,
    repoConfig: repoCfg,
  };
}

if (require.main === module) {
  const repoDir = process.argv[2] || '.';
  const result = detectStack(path.resolve(repoDir), {
    buildCommand: process.env.BUILD_COMMAND,
    startCommand: process.env.START_COMMAND,
    port: process.env.APP_PORT ? Number(process.env.APP_PORT) : undefined,
    platform: process.env.PLATFORM_OVERRIDE || undefined,
  });
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { detectStack, parseRepoConfig };
