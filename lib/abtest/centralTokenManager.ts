import { createCipheriv, createDecipheriv, createHash, createSign, randomBytes } from 'node:crypto';
import { getAuthSecret } from '@/lib/auth/secret';
import redis from '@/lib/redis';

const VAULT_REDIS_KEY = 'abtest:central:admin-token-vault';
const APP_CACHE_REDIS_KEY = 'abtest:central:app-inst-token';

export type CentralTokenSource = 'github-app' | 'admin-vault' | 'env-pat' | 'unconfigured';

function deriveVaultKey(): Buffer {
  return createHash('sha256')
    .update(`driftseek-central-token-vault:${getAuthSecret()}`)
    .digest();
}

function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveVaultKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: enc.toString('base64'),
  });
}

function decryptSecret(envelopeStr: string): string | null {
  try {
    const parsed = JSON.parse(envelopeStr) as {
      iv: string;
      tag: string;
      data: string;
    };
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveVaultKey(),
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

function hasGitHubAppConfig(): boolean {
  return Boolean(
    process.env.GITHUB_APP_ID?.trim() &&
      process.env.GITHUB_APP_INSTALLATION_ID?.trim() &&
      process.env.GITHUB_APP_PRIVATE_KEY?.trim()
  );
}

function createGitHubAppJwt(appId: string, privateKeyPem: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iat: nowSec - 60,
      exp: nowSec + 540, // 9 minutes max
      iss: appId,
    })
  ).toString('base64url');

  const signingInput = `${header}.${payload}`;
  const normalizedPem = privateKeyPem.replace(/\\n/g, '\n');
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(normalizedPem).toString('base64url');
  return `${signingInput}.${signature}`;
}

async function mintGitHubAppInstallationToken(): Promise<string | null> {
  const appId = (process.env.GITHUB_APP_ID || '').trim();
  const installationId = (process.env.GITHUB_APP_INSTALLATION_ID || '').trim();
  const privateKey = (process.env.GITHUB_APP_PRIVATE_KEY || '').trim();
  if (!appId || !installationId || !privateKey) return null;

  try {
    const cachedRaw = await redis.get(APP_CACHE_REDIS_KEY);
    if (cachedRaw) {
      const dec = decryptSecret(cachedRaw);
      if (dec) {
        const parsed = JSON.parse(dec) as { token: string; expiresAt: number };
        if (parsed?.token && Date.now() < parsed.expiresAt - 120_000) {
          return parsed.token;
        }
      }
    }
  } catch {
    // Cache miss or Redis unreachable, mint fresh token cleanly
  }

  try {
    const appJwt = createGitHubAppJwt(appId, privateKey);
    const res = await fetch(
      `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${appJwt}`,
          Accept: 'application/vnd.github.v3+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          repositories: ['drift_seek'],
          permissions: { actions: 'write', contents: 'read' },
        }),
        cache: 'no-store',
      }
    );

    if (!res.ok) return null;
    const data = (await res.json()) as { token?: string; expires_at?: string };
    if (!data?.token) return null;

    const expiresAt = data.expires_at ? Date.parse(data.expires_at) : Date.now() + 55 * 60 * 1000;
    const ttlSec = Math.max(300, Math.floor((expiresAt - Date.now()) / 1000) - 120);
    await redis
      .set(
        APP_CACHE_REDIS_KEY,
        encryptSecret(JSON.stringify({ token: data.token, expiresAt })),
        'EX',
        ttlSec
      )
      .catch(() => {});

    return data.token;
  } catch (err) {
    console.error('[CentralTokenManager] GitHub App token mint failed:', err);
    return null;
  }
}

export async function storeCentralAdminToken(
  tokenValue: string,
  linkedByEmail: string,
  linkedByUsername?: string
): Promise<void> {
  const payload = JSON.stringify({
    token: tokenValue.trim(),
    linkedByEmail: linkedByEmail.trim().toLowerCase(),
    linkedByUsername: linkedByUsername || '',
    linkedAt: new Date().toISOString(),
  });
  await redis.set(VAULT_REDIS_KEY, encryptSecret(payload), 'EX', 30 * 24 * 60 * 60);
}

export async function clearCentralAdminToken(): Promise<void> {
  await redis.del(VAULT_REDIS_KEY);
}

async function readAdminVault(): Promise<{
  token: string;
  linkedByEmail: string;
  linkedByUsername: string;
  linkedAt: string;
} | null> {
  try {
    const raw = await redis.get(VAULT_REDIS_KEY);
    if (!raw) return null;
    const dec = decryptSecret(raw);
    if (!dec) return null;
    const parsed = JSON.parse(dec) as {
      token?: string;
      linkedByEmail?: string;
      linkedByUsername?: string;
      linkedAt?: string;
    };
    if (!parsed?.token) return null;
    return {
      token: parsed.token,
      linkedByEmail: parsed.linkedByEmail || '',
      linkedByUsername: parsed.linkedByUsername || '',
      linkedAt: parsed.linkedAt || '',
    };
  } catch {
    return null;
  }
}

/**
 * Resolves the server-only trigger token for central runner dispatches:
 * 1. Auto-generated & auto-refreshed 1-hour GitHub App installation token
 * 2. AES-256-GCM encrypted Admin Vault session token
 * 3. Server `.env` GITHUB_ACTION_TRIGGER_TOKEN fallback
 */
export async function resolveCentralTriggerToken(): Promise<{
  token: string | null;
  source: CentralTokenSource;
}> {
  if (hasGitHubAppConfig()) {
    const appToken = await mintGitHubAppInstallationToken();
    if (appToken) {
      return { token: appToken, source: 'github-app' };
    }
  }

  const vault = await readAdminVault();
  if (vault?.token) {
    return { token: vault.token, source: 'admin-vault' };
  }

  const envPat = (process.env.GITHUB_ACTION_TRIGGER_TOKEN || '').trim();
  if (envPat) {
    return { token: envPat, source: 'env-pat' };
  }

  return { token: null, source: 'unconfigured' };
}

/**
 * Safe metadata status for Admin UI (never returns any secret value).
 */
export async function getCentralTokenStatus(): Promise<{
  configured: boolean;
  source: CentralTokenSource;
  autoRefreshSupported: boolean;
  vaultLinkedAt?: string;
  vaultLinkedBy?: string;
}> {
  if (hasGitHubAppConfig()) {
    return {
      configured: true,
      source: 'github-app',
      autoRefreshSupported: true,
    };
  }

  const vault = await readAdminVault();
  if (vault?.token) {
    return {
      configured: true,
      source: 'admin-vault',
      autoRefreshSupported: true,
      vaultLinkedAt: vault.linkedAt,
      vaultLinkedBy: vault.linkedByUsername || vault.linkedByEmail,
    };
  }

  if ((process.env.GITHUB_ACTION_TRIGGER_TOKEN || '').trim()) {
    return {
      configured: true,
      source: 'env-pat',
      autoRefreshSupported: false,
    };
  }

  return {
    configured: false,
    source: 'unconfigured',
    autoRefreshSupported: false,
  };
}
