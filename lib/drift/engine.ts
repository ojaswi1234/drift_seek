import Dockerode from 'dockerode';
import YAML from 'yaml';

export interface OwnerContext {
  email?: string | null;
  username?: string | null;
}

export interface LiveContainerSummary {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: string;
  status: string;
}

export interface ParsedDockerSpec {
  sourceType: 'dockerfile' | 'compose';
  resolvedServiceName?: string | null;
  image: string | null;
  env: Record<string, string>;
  passthroughEnvKeys: string[];
  envFiles: string[];
  ports: string[];
  workdir: string | null;
  memoryLimitMb: number | null;
  cpus: number | null;
}

export interface RedactedDockerSpec {
  sourceType: 'dockerfile' | 'compose';
  resolvedServiceName?: string | null;
  image: string | null;
  envKeys: string[];
  envCount: number;
  passthroughEnvKeys: string[];
  envFiles: string[];
  ports: string[];
  workdir: string | null;
  memoryLimitMb: number | null;
  cpus: number | null;
}

export interface LiveContainerConfig {
  id: string;
  name: string;
  image: string;
  running: boolean;
  env: Record<string, string>;
  ports: string[];
  workdir: string | null;
  memoryLimitMb: number | null;
  cpus: number | null;
  labels: Record<string, string>;
}

export interface DriftItem {
  category: 'ENV' | 'RESOURCE' | 'PORT' | 'IMAGE' | 'WORKDIR';
  key: string;
  driftType: 'ADDED_IN_LIVE' | 'MISSING_IN_LIVE' | 'MODIFIED';
  severity: 'critical' | 'warning' | 'info';
  expected: string;
  actual: string;
  message: string;
}

export interface DriftComparisonReport {
  status: 'IN_SYNC' | 'DRIFT_DETECTED';
  driftCount: number;
  drifts: DriftItem[];
}

const SENSITIVE_KEY_REGEX =
  /(SECRET|PASSWORD|PASSWD|TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|AUTH|CREDENTIAL|URI|DSN|CONN|CONNECTION|SALT|CERT|PEM|WEBHOOK|SIGNING|COOKIE|SESSION|PRIVATE|DATABASE_URL|REDIS_URL|MONGO_URL|MONGODB_URL|POSTGRES_URL|MYSQL_URL|PAT)/i;

// Runtime environment variables injected automatically by OS/runtime base images rather than app Dockerfile
const IGNORED_RUNTIME_ENV_KEYS = new Set([
  'PATH',
  'HOSTNAME',
  'HOME',
  'TERM',
  'SHLVL',
  'PWD',
  '_',
  'LANG',
  'LC_ALL',
  'TZ',
  'GPG_KEY',
  'DEBIAN_FRONTEND',
  // Node / JS
  'NODE_VERSION',
  'YARN_VERSION',
  'NPM_CONFIG_LOGLEVEL',
  'PNPM_HOME',
  // Python
  'PYTHON_VERSION',
  'PYTHON_PIP_VERSION',
  'PYTHON_SETUPTOOLS_VERSION',
  'PYTHON_GET_PIP_URL',
  'PYTHON_GET_PIP_SHA256',
  'PIP_VERSION',
  'PYTHONDONTWRITEBYTECODE',
  // Go / Rust / Java / Ruby / PHP
  'GOLANG_VERSION',
  'GOPATH',
  'GOCACHE',
  'RUST_VERSION',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'JAVA_HOME',
  'JAVA_VERSION',
  'RUBY_MAJOR',
  'RUBY_VERSION',
  'GEM_HOME',
  'BUNDLE_SILENCE_ROOT_WARNING',
  'PHP_VERSION',
  'PHPIZE_DEPS',
  // Common DB / Proxy runtime defaults
  'NGINX_VERSION',
  'NJS_VERSION',
  'PKG_RELEASE',
  'PG_MAJOR',
  'PG_VERSION',
  'PGDATA',
  'GOSU_VERSION',
  'REDIS_VERSION',
  'REDIS_DOWNLOAD_URL',
  'REDIS_DOWNLOAD_SHA',
]);

function createDockerClient(): Dockerode {
  const dockerHost = process.env.DOCKER_HOST?.trim();
  if (dockerHost) {
    try {
      const parsed = new URL(dockerHost);
      if (parsed.protocol === 'tcp:' || parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return new Dockerode({
          host: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : 2375,
          protocol: parsed.protocol === 'https:' ? 'https' : 'http',
        });
      }
      if (parsed.protocol === 'unix:') {
        return new Dockerode({ socketPath: parsed.pathname });
      }
    } catch {
      return new Dockerode({ socketPath: dockerHost });
    }
  }

  if (process.platform === 'win32') {
    return new Dockerode({ socketPath: '//./pipe/docker_engine' });
  }
  return new Dockerode({ socketPath: '/var/run/docker.sock' });
}

function isContainerOwnedByUser(
  labels: Record<string, string> | undefined,
  containerName: string,
  owner?: OwnerContext
): boolean {
  const cleanEmail = owner?.email?.trim().toLowerCase() || '';
  const cleanUser = owner?.username?.trim().toLowerCase() || '';
  const labelOwner = (labels?.['driftseek.owner'] || '').trim().toLowerCase();

  // If explicitly labeled with an owner, only that owner may list/inspect it
  if (labelOwner) {
    return Boolean(
      (cleanEmail && labelOwner === cleanEmail) || (cleanUser && labelOwner === cleanUser)
    );
  }

  // Never expose another user's terminal shell sandbox containers
  if (containerName.startsWith('drift_shell_')) {
    return false;
  }

  // In production, unlabeled containers are hidden unless explicitly opted in for single-tenant self-hosting
  if (process.env.NODE_ENV === 'production') {
    return process.env.DRIFT_ALLOW_UNLABELED_CONTAINERS === 'true';
  }

  // In local development, allow inspecting local Docker Desktop containers
  return true;
}

export async function listLiveContainers(owner?: OwnerContext): Promise<{
  dockerAvailable: boolean;
  containers: LiveContainerSummary[];
  restrictedByTenantPolicy?: boolean;
  error?: string;
}> {
  const docker = createDockerClient();
  try {
    await docker.ping();
    const list = await docker.listContainers({ all: true });
    const filtered = list.filter((c) => {
      const name = (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, '');
      const labels = (c as unknown as { Labels?: Record<string, string> }).Labels;
      return isContainerOwnedByUser(labels, name, owner);
    });

    const containers: LiveContainerSummary[] = filtered.map((c) => ({
      id: c.Id,
      shortId: c.Id.slice(0, 12),
      name: (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, ''),
      image: c.Image,
      state: c.State,
      status: c.Status,
    }));

    return {
      dockerAvailable: true,
      containers,
      restrictedByTenantPolicy: list.length > 0 && containers.length === 0,
    };
  } catch (err) {
    return {
      dockerAvailable: false,
      containers: [],
      error:
        err instanceof Error
          ? `Docker daemon unreachable: ${err.message}`
          : 'Docker daemon is not running or socket access is unavailable.',
    };
  }
}

function extractCpus(hostConfig: Record<string, unknown> | undefined): number | null {
  if (!hostConfig) return null;
  const nanoCpus = Number(hostConfig.NanoCpus || 0);
  if (Number.isFinite(nanoCpus) && nanoCpus > 0) {
    return Number((nanoCpus / 1e9).toFixed(2));
  }
  const cpuQuota = Number(hostConfig.CpuQuota || 0);
  const cpuPeriod = Number(hostConfig.CpuPeriod || 0) || 100000;
  if (Number.isFinite(cpuQuota) && cpuQuota > 0 && cpuPeriod > 0) {
    return Number((cpuQuota / cpuPeriod).toFixed(2));
  }
  return null;
}

/**
 * Normalizes a raw `docker inspect` object (from dockerode or uploaded CLI JSON)
 * into a structured LiveContainerConfig.
 */
export function parseRawInspectPayload(rawInput: unknown): LiveContainerConfig {
  const candidate = Array.isArray(rawInput) ? rawInput[0] : rawInput;
  if (!candidate || typeof candidate !== 'object') {
    throw new Error('Invalid docker inspect JSON: expected container object or array.');
  }

  const info = candidate as Record<string, unknown>;
  const config = (info.Config && typeof info.Config === 'object' ? info.Config : {}) as Record<
    string,
    unknown
  >;
  const hostConfig = (
    info.HostConfig && typeof info.HostConfig === 'object' ? info.HostConfig : {}
  ) as Record<string, unknown>;
  const state = (info.State && typeof info.State === 'object' ? info.State : {}) as Record<
    string,
    unknown
  >;

  const envList = Array.isArray(config.Env) ? config.Env : [];
  const env: Record<string, string> = {};
  for (const entry of envList) {
    if (typeof entry !== 'string') continue;
    const eqIdx = entry.indexOf('=');
    if (eqIdx > 0) {
      const key = entry.slice(0, eqIdx).trim();
      const value = entry.slice(eqIdx + 1);
      if (key && !IGNORED_RUNTIME_ENV_KEYS.has(key)) {
        env[key] = value;
      }
    }
  }

  const portSet = new Set<string>();
  const exposedPorts =
    config.ExposedPorts && typeof config.ExposedPorts === 'object'
      ? (config.ExposedPorts as Record<string, unknown>)
      : {};
  for (const key of Object.keys(exposedPorts)) {
    const portNum = key.split('/')[0];
    if (/^\d+$/.test(portNum)) portSet.add(portNum);
  }
  const portBindings =
    hostConfig.PortBindings && typeof hostConfig.PortBindings === 'object'
      ? (hostConfig.PortBindings as Record<string, unknown>)
      : {};
  for (const key of Object.keys(portBindings)) {
    const portNum = key.split('/')[0];
    if (/^\d+$/.test(portNum)) portSet.add(portNum);
  }

  const labelsRaw =
    config.Labels && typeof config.Labels === 'object'
      ? (config.Labels as Record<string, unknown>)
      : {};
  const labels: Record<string, string> = {};
  for (const [k, v] of Object.entries(labelsRaw)) {
    if (typeof v === 'string') labels[k] = v;
  }

  const id = typeof info.Id === 'string' && info.Id ? info.Id : 'snapshot';
  const rawName = typeof info.Name === 'string' && info.Name ? info.Name : id.slice(0, 12);
  const memBytes = Number(hostConfig.Memory || 0);

  return {
    id,
    name: rawName.replace(/^\//, ''),
    image: typeof config.Image === 'string' ? config.Image : '',
    running: Boolean(state.Running ?? true),
    env,
    ports: Array.from(portSet).sort((a, b) => Number(a) - Number(b)),
    workdir: typeof config.WorkingDir === 'string' && config.WorkingDir ? config.WorkingDir : null,
    memoryLimitMb: Number.isFinite(memBytes) && memBytes > 0 ? Math.round(memBytes / (1024 * 1024)) : null,
    cpus: extractCpus(hostConfig),
    labels,
  };
}

export async function inspectLiveContainer(
  containerId: string,
  owner?: OwnerContext
): Promise<LiveContainerConfig> {
  const docker = createDockerClient();
  const info = await docker.getContainer(containerId).inspect();
  const parsed = parseRawInspectPayload(info);

  if (!isContainerOwnedByUser(parsed.labels, parsed.name, owner)) {
    throw new Error('Forbidden: container does not belong to your account.');
  }

  return parsed;
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trim();
    }
  }
  return line.trim();
}

function addPortToken(token: string, portSet: Set<string>): void {
  const base = token.split('/')[0].trim();
  if (/^\d+$/.test(base)) {
    portSet.add(base);
    return;
  }
  const rangeMatch = base.match(/^(\d+)-(\d+)$/);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (end >= start && end - start <= 50) {
      for (let p = start; p <= end; p++) {
        portSet.add(String(p));
      }
    }
  }
}

function interpolateVars(value: string, vars: Record<string, string>): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (full, braced, fallback, bare) => {
    const key = braced || bare;
    if (key in vars && vars[key] !== '') {
      return vars[key];
    }
    if (fallback !== undefined) {
      return fallback;
    }
    return full;
  });
}

export function parseDockerfileConfig(content: string): ParsedDockerSpec {
  const globalArgs: Record<string, string> = {};
  let stageArgs: Record<string, string> = {};
  let env: Record<string, string> = {};
  let portSet = new Set<string>();
  let image: string | null = null;
  let workdir: string | null = null;
  let seenFrom = false;

  // Join line continuations (`\`)
  const normalized = content.replace(/\\\r?\n\s*/g, ' ');
  const lines = normalized.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = stripInlineComment(trimmed);
    if (!line) continue;

    const fromMatch = line.match(/^FROM\s+(?:--platform=\S+\s+)?([^\s]+)(?:\s+AS\s+\S+)?/i);
    if (fromMatch) {
      // Final runtime container corresponds to the last FROM stage in multi-stage builds
      seenFrom = true;
      stageArgs = { ...globalArgs };
      env = {};
      portSet = new Set<string>();
      workdir = null;
      image = interpolateVars(fromMatch[1], globalArgs);
      continue;
    }

    const argMatch = line.match(/^ARG\s+([A-Za-z_][A-Za-z0-9_]*)(?:=(.*))?$/i);
    if (argMatch) {
      const argKey = argMatch[1];
      const argVal = argMatch[2] !== undefined ? unquote(argMatch[2]) : '';
      if (!seenFrom) {
        globalArgs[argKey] = argVal;
      } else {
        stageArgs[argKey] = interpolateVars(argVal, { ...stageArgs, ...env });
      }
      continue;
    }

    const workdirMatch = line.match(/^WORKDIR\s+(.+)$/i);
    if (workdirMatch) {
      workdir = interpolateVars(unquote(workdirMatch[1]), { ...stageArgs, ...env });
      continue;
    }

    const exposeMatch = line.match(/^EXPOSE\s+(.+)$/i);
    if (exposeMatch) {
      const resolved = interpolateVars(exposeMatch[1], { ...stageArgs, ...env });
      for (const t of resolved.split(/\s+/)) {
        addPortToken(t, portSet);
      }
      continue;
    }

    const envMatch = line.match(/^ENV\s+(.+)$/i);
    if (envMatch) {
      const rest = envMatch[1].trim();
      if (rest.includes('=')) {
        const pairRegex = /([A-Za-z_][A-Za-z0-9_]*)=("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|[^\s]+)/g;
        let match;
        while ((match = pairRegex.exec(rest)) !== null) {
          env[match[1]] = interpolateVars(unquote(match[2]), { ...stageArgs, ...env });
        }
      } else {
        const spaceIdx = rest.search(/\s/);
        if (spaceIdx > 0) {
          const key = rest.slice(0, spaceIdx).trim();
          const val = interpolateVars(unquote(rest.slice(spaceIdx + 1)), { ...stageArgs, ...env });
          if (key) env[key] = val;
        }
      }
    }
  }

  return {
    sourceType: 'dockerfile',
    image,
    env,
    passthroughEnvKeys: [],
    envFiles: [],
    ports: Array.from(portSet).sort((a, b) => Number(a) - Number(b)),
    workdir,
    memoryLimitMb: null,
    cpus: null,
  };
}

function parseMemoryMb(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw / (1024 * 1024));
  }
  if (typeof raw !== 'string') return null;
  const match = raw.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|k|kb|kib|m|mb|mib|g|gb|gib)?$/);
  if (!match) return null;
  const num = Number(match[1]);
  const unit = match[2] || 'b';
  if (unit.startsWith('g')) return Math.round(num * 1024);
  if (unit.startsWith('m')) return Math.round(num);
  if (unit.startsWith('k')) return Math.round(num / 1024);
  return Math.round(num / (1024 * 1024));
}

function normalizeDockerImageName(image: string): string {
  let clean = image.trim().toLowerCase();
  clean = clean.replace(/^docker\.io\/library\//, '').replace(/^docker\.io\//, '');
  if (!clean.includes(':') && !clean.includes('@')) {
    clean = `${clean}:latest`;
  }
  return clean;
}

export function parseComposeConfig(
  content: string,
  serviceName?: string,
  containerHint?: { name?: string; image?: string }
): ParsedDockerSpec {
  const doc = YAML.parse(content) as Record<string, unknown> | null;
  const services =
    doc && typeof doc === 'object' && doc.services && typeof doc.services === 'object'
      ? (doc.services as Record<string, Record<string, unknown>>)
      : {};

  const serviceKeys = Object.keys(services);
  let targetKey: string | null = null;

  if (serviceName && services[serviceName]) {
    targetKey = serviceName;
  } else if (containerHint) {
    const hintName = (containerHint.name || '').toLowerCase();
    const hintImage = containerHint.image ? normalizeDockerImageName(containerHint.image) : '';
    targetKey =
      serviceKeys.find((k) => {
        const svc = services[k] || {};
        const cName = typeof svc.container_name === 'string' ? svc.container_name.toLowerCase() : '';
        const svcImg = typeof svc.image === 'string' ? normalizeDockerImageName(svc.image) : '';
        return (
          (hintName && (cName === hintName || k.toLowerCase() === hintName)) ||
          (hintImage && svcImg && svcImg === hintImage)
        );
      }) || null;
  }
  if (!targetKey && serviceKeys.length > 0) {
    targetKey = serviceKeys[0];
  }

  const svc = targetKey ? services[targetKey] || {} : {};
  const env: Record<string, string> = {};
  const passthroughSet = new Set<string>();
  const envFiles: string[] = [];
  const portSet = new Set<string>();

  // Parse environment (array or object)
  if (Array.isArray(svc.environment)) {
    for (const item of svc.environment) {
      if (typeof item !== 'string') continue;
      const eq = item.indexOf('=');
      if (eq > 0) {
        env[item.slice(0, eq).trim()] = item.slice(eq + 1);
      } else if (item.trim()) {
        passthroughSet.add(item.trim());
      }
    }
  } else if (svc.environment && typeof svc.environment === 'object') {
    for (const [k, v] of Object.entries(svc.environment as Record<string, unknown>)) {
      if (v === null || v === undefined) {
        passthroughSet.add(k.trim());
      } else {
        env[k.trim()] = String(v);
      }
    }
  }

  // Parse env_file references
  if (typeof svc.env_file === 'string') {
    envFiles.push(svc.env_file);
  } else if (Array.isArray(svc.env_file)) {
    for (const ef of svc.env_file) {
      if (typeof ef === 'string') envFiles.push(ef);
      else if (ef && typeof ef === 'object' && typeof (ef as { path?: unknown }).path === 'string') {
        envFiles.push(String((ef as { path: string }).path));
      }
    }
  }

  // Parse ports + expose
  if (Array.isArray(svc.ports)) {
    for (const entry of svc.ports) {
      if (typeof entry === 'number') {
        portSet.add(String(entry));
      } else if (typeof entry === 'string') {
        const clean = entry.split('/')[0].trim();
        const parts = clean.split(':');
        addPortToken(parts[parts.length - 1], portSet);
      } else if (entry && typeof entry === 'object' && (entry as { target?: unknown }).target) {
        addPortToken(String((entry as { target: unknown }).target), portSet);
      }
    }
  }
  if (Array.isArray(svc.expose)) {
    for (const entry of svc.expose) {
      addPortToken(String(entry), portSet);
    }
  }

  // Parse limits (only deploy.resources.limits or top-level mem_limit/cpus, never reservations)
  const deployLimits =
    svc.deploy &&
    typeof svc.deploy === 'object' &&
    (svc.deploy as Record<string, unknown>).resources &&
    typeof (svc.deploy as Record<string, unknown>).resources === 'object' &&
    ((svc.deploy as Record<string, unknown>).resources as Record<string, unknown>).limits &&
    typeof ((svc.deploy as Record<string, unknown>).resources as Record<string, unknown>).limits === 'object'
      ? (((svc.deploy as Record<string, unknown>).resources as Record<string, unknown>).limits as Record<
          string,
          unknown
        >)
      : null;

  const memoryLimitMb =
    parseMemoryMb(deployLimits?.memory) ?? parseMemoryMb(svc.mem_limit);
  const rawCpus = deployLimits?.cpus ?? svc.cpus;
  const parsedCpus = rawCpus !== undefined && rawCpus !== null ? Number(rawCpus) : NaN;
  const cpus = Number.isFinite(parsedCpus) && parsedCpus > 0 ? parsedCpus : null;

  return {
    sourceType: 'compose',
    resolvedServiceName: targetKey,
    image: typeof svc.image === 'string' ? svc.image : null,
    env,
    passthroughEnvKeys: Array.from(passthroughSet).sort(),
    envFiles,
    ports: Array.from(portSet).sort((a, b) => Number(a) - Number(b)),
    workdir: typeof svc.working_dir === 'string' ? svc.working_dir : null,
    memoryLimitMb,
    cpus,
  };
}

function isSensitiveEnv(key: string, val?: string | null): boolean {
  if (SENSITIVE_KEY_REGEX.test(key)) return true;
  if (val && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/@\s]+@/.test(val)) {
    return true;
  }
  return false;
}

function isDynamicPlaceholder(val: string): boolean {
  const trimmed = val.trim();
  return /^\$(?:\{[^}]+\}|[A-Za-z_][A-Za-z0-9_]*)$/.test(trimmed);
}

function formatDisplayValue(key: string, val: string | null | undefined): string {
  if (val === null || val === undefined || val === '') return '(unset)';
  if (isSensitiveEnv(key, val)) {
    return '[REDACTED]';
  }
  return val;
}

export function redactSpecForResponse(spec: ParsedDockerSpec): RedactedDockerSpec {
  const envKeys = Object.keys(spec.env).sort();
  return {
    sourceType: spec.sourceType,
    resolvedServiceName: spec.resolvedServiceName,
    image: spec.image,
    envKeys,
    envCount: envKeys.length,
    passthroughEnvKeys: spec.passthroughEnvKeys,
    envFiles: spec.envFiles,
    ports: spec.ports,
    workdir: spec.workdir,
    memoryLimitMb: spec.memoryLimitMb,
    cpus: spec.cpus,
  };
}

export function compareDrift(
  live: LiveContainerConfig,
  gitSpec: ParsedDockerSpec
): DriftComparisonReport {
  const drifts: DriftItem[] = [];
  const passthroughSet = new Set(gitSpec.passthroughEnvKeys);
  const hasEnvFiles = gitSpec.envFiles.length > 0;

  // 1. Compare Environment Variables
  const allEnvKeys = new Set([
    ...Object.keys(gitSpec.env),
    ...gitSpec.passthroughEnvKeys,
    ...Object.keys(live.env),
  ]);

  for (const key of Array.from(allEnvKeys).sort()) {
    const inGit = key in gitSpec.env;
    const isPassthrough = passthroughSet.has(key);
    const inLive = key in live.env;
    const gitVal = gitSpec.env[key];
    const liveVal = live.env[key];

    if (isPassthrough) {
      if (!inLive) {
        drifts.push({
          category: 'ENV',
          key,
          driftType: 'MISSING_IN_LIVE',
          severity: 'warning',
          expected: '(host passthrough declared in GitHub)',
          actual: '(missing)',
          message: `GitHub Compose declares passthrough env "${key}", but it is missing from the live container.`,
        });
      }
      continue;
    }

    if (inLive && !inGit) {
      drifts.push({
        category: 'ENV',
        key,
        driftType: 'ADDED_IN_LIVE',
        severity: hasEnvFiles ? 'info' : 'warning',
        expected: hasEnvFiles ? `(env_file: ${gitSpec.envFiles.join(', ')})` : '(not in GitHub)',
        actual: formatDisplayValue(key, liveVal),
        message: hasEnvFiles
          ? `Live container defines env "${key}" (may originate from declared env_file: ${gitSpec.envFiles.join(', ')}).`
          : `Live container has env "${key}" not declared in GitHub config (possible manual hotfix).`,
      });
    } else if (inGit && !inLive) {
      drifts.push({
        category: 'ENV',
        key,
        driftType: 'MISSING_IN_LIVE',
        severity: 'critical',
        expected: formatDisplayValue(key, gitVal),
        actual: '(missing)',
        message: `GitHub declares "${key}", but it is missing from the live container.`,
      });
    } else if (inGit && inLive && gitVal !== liveVal && !isDynamicPlaceholder(gitVal)) {
      drifts.push({
        category: 'ENV',
        key,
        driftType: 'MODIFIED',
        severity: 'critical',
        expected: formatDisplayValue(key, gitVal),
        actual: formatDisplayValue(key, liveVal),
        message: `Env "${key}" value in live container differs from GitHub.`,
      });
    }
  }

  // 2. Compare Memory Limit (detects 2:00 AM manual `--memory` hotfixes)
  if (gitSpec.memoryLimitMb !== null && live.memoryLimitMb !== gitSpec.memoryLimitMb) {
    drifts.push({
      category: 'RESOURCE',
      key: 'memory_limit',
      driftType: live.memoryLimitMb === null ? 'MISSING_IN_LIVE' : 'MODIFIED',
      severity: 'critical',
      expected: `${gitSpec.memoryLimitMb} MB`,
      actual: live.memoryLimitMb !== null ? `${live.memoryLimitMb} MB` : 'unlimited',
      message: `Container memory limit (${live.memoryLimitMb ?? 'unlimited'} MB) differs from GitHub spec (${gitSpec.memoryLimitMb} MB).`,
    });
  } else if (gitSpec.memoryLimitMb === null && live.memoryLimitMb !== null) {
    drifts.push({
      category: 'RESOURCE',
      key: 'memory_limit',
      driftType: 'ADDED_IN_LIVE',
      severity: 'warning',
      expected: 'unspecified in GitHub',
      actual: `${live.memoryLimitMb} MB`,
      message: `Live container has a manual memory limit (${live.memoryLimitMb} MB) not tracked in GitHub.`,
    });
  }

  // 3. Compare CPU Limit
  if (gitSpec.cpus !== null && live.cpus !== gitSpec.cpus) {
    drifts.push({
      category: 'RESOURCE',
      key: 'cpus',
      driftType: live.cpus === null ? 'MISSING_IN_LIVE' : 'MODIFIED',
      severity: 'warning',
      expected: `${gitSpec.cpus} vCPU`,
      actual: live.cpus !== null ? `${live.cpus} vCPU` : 'unlimited',
      message: `Container CPU limit (${live.cpus ?? 'unlimited'}) differs from GitHub spec (${gitSpec.cpus}).`,
    });
  } else if (gitSpec.cpus === null && live.cpus !== null) {
    drifts.push({
      category: 'RESOURCE',
      key: 'cpus',
      driftType: 'ADDED_IN_LIVE',
      severity: 'warning',
      expected: 'unspecified in GitHub',
      actual: `${live.cpus} vCPU`,
      message: `Live container has a manual CPU limit (${live.cpus} vCPU) not tracked in GitHub.`,
    });
  }

  // 4. Compare Ports
  const gitPorts = new Set(gitSpec.ports);
  const livePorts = new Set(live.ports);
  for (const p of gitPorts) {
    if (!livePorts.has(p)) {
      drifts.push({
        category: 'PORT',
        key: `port:${p}`,
        driftType: 'MISSING_IN_LIVE',
        severity: 'warning',
        expected: p,
        actual: '(not exposed)',
        message: `Port ${p} declared in GitHub is not exposed on the live container.`,
      });
    }
  }
  for (const p of livePorts) {
    if (!gitPorts.has(p)) {
      drifts.push({
        category: 'PORT',
        key: `port:${p}`,
        driftType: 'ADDED_IN_LIVE',
        severity: gitPorts.size > 0 ? 'warning' : 'info',
        expected: '(not in GitHub)',
        actual: p,
        message: `Live container exposes port ${p} not declared in GitHub.`,
      });
    }
  }

  // 5. Compare Workdir
  if (gitSpec.workdir && live.workdir && gitSpec.workdir !== live.workdir) {
    drifts.push({
      category: 'WORKDIR',
      key: 'working_dir',
      driftType: 'MODIFIED',
      severity: 'info',
      expected: gitSpec.workdir,
      actual: live.workdir,
      message: `Working directory "${live.workdir}" differs from GitHub config "${gitSpec.workdir}".`,
    });
  }

  // 6. Compare Image (for Compose, with normalized registry/tag handling)
  if (
    gitSpec.sourceType === 'compose' &&
    gitSpec.image &&
    live.image &&
    normalizeDockerImageName(gitSpec.image) !== normalizeDockerImageName(live.image)
  ) {
    drifts.push({
      category: 'IMAGE',
      key: 'image',
      driftType: 'MODIFIED',
      severity: 'critical',
      expected: gitSpec.image,
      actual: live.image,
      message: `Live container image "${live.image}" differs from GitHub compose image "${gitSpec.image}".`,
    });
  }

  return {
    status: drifts.length > 0 ? 'DRIFT_DETECTED' : 'IN_SYNC',
    driftCount: drifts.length,
    drifts,
  };
}
