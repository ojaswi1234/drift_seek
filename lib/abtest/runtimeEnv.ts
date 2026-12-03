import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getAuthSecret } from '@/lib/auth/secret';
import redis from '@/lib/redis';

export interface RuntimeEnvPair {
  key: string;
  value: string;
}

const RUNTIME_ENV_TTL_SECONDS = 900; // 15 minutes max lifetime

export const BLOCKED_RUNTIME_ENV_KEYS = new Set([
  'PATH',
  'HOME',
  'PWD',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'NODE_OPTIONS',
  'PYTHONPATH',
  'PYTHONHOME',
  'RUSTFLAGS',
  'GOFLAGS',
  'JAVA_TOOL_OPTIONS',
  'BASH_ENV',
  'ENV',
  'SHELLOPTS',
  'PS4',
  'SEEK_API_TOKEN',
  'AB_SANDBOX_ENV_FETCH_TOKEN',
  'GITHUB_TOKEN',
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
]);

function getKeyMaterial(): Buffer {
  const secret = (process.env.SEEK_API_TOKEN || '').trim() || getAuthSecret();
  return createHash('sha256').update(`abtest-runtime-env:${secret}`).digest();
}

function sanitizeEnvPairs(pairs: RuntimeEnvPair[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of pairs) {
    const key = String(item.key || '').trim();
    if (!/^[A-Z_][A-Z0-9_]{0,63}$/i.test(key)) {
      throw new Error(`Invalid environment variable name: "${key}"`);
    }
    if (BLOCKED_RUNTIME_ENV_KEYS.has(key.toUpperCase())) {
      throw new Error(`Protected runtime variable cannot be overridden: "${key}"`);
    }
    // Prevent --env-file line injection by removing newlines and null bytes
    const value = String(item.value ?? '').replace(/[\r\n\0]/g, '');
    result[key] = value;
  }
  return result;
}

function redisKey(runId: string): string {
  return `abtest:env:${runId}`;
}

/**
 * Encrypts runtime env credentials with AES-256-GCM and stores them in Redis
 * with a strict 15-minute expiration. Never persisted to MongoDB or workflow logs.
 */
export async function storeEphemeralRuntimeEnv(
  runId: string,
  pairs: RuntimeEnvPair[]
): Promise<number> {
  const envMap = sanitizeEnvPairs(pairs);
  const keys = Object.keys(envMap);
  if (keys.length === 0) return 0;

  const key = getKeyMaterial();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(envMap), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope = JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    data: ciphertext.toString('base64'),
  });

  await redis.set(redisKey(runId), envelope, 'EX', RUNTIME_ENV_TTL_SECONDS);
  return keys.length;
}

/**
 * Atomically reads and destroys the encrypted runtime env bundle in a single Redis MULTI transaction.
 */
export async function consumeEphemeralRuntimeEnv(
  runId: string
): Promise<Record<string, string> | null> {
  const keyName = redisKey(runId);
  const txRes = await redis.multi().get(keyName).del(keyName).exec();
  const rawEnvelope = txRes?.[0]?.[1];
  if (typeof rawEnvelope !== 'string' || !rawEnvelope) {
    return null;
  }

  const parsed = JSON.parse(rawEnvelope) as {
    v: number;
    iv: string;
    tag: string;
    data: string;
  };
  const key = getKeyMaterial();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');

  const envObj = JSON.parse(plaintext) as Record<string, string>;
  return envObj;
}

export async function purgeEphemeralRuntimeEnv(runId: string): Promise<void> {
  await redis.del(redisKey(runId)).catch(() => {});
}
