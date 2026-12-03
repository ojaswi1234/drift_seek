import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';

export interface GitHubOidcClaims {
  iss?: string;
  sub?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  repository?: string;
  repository_owner?: string;
  actor?: string;
  ref?: string;
  sha?: string;
  run_id?: string;
  job_workflow_ref?: string;
}

const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const GITHUB_JWKS_URL = 'https://token.actions.githubusercontent.com/.well-known/jwks';
const JWKS_CACHE_MS = 60 * 60 * 1000;

let cachedJwks: { fetchedAt: number; keys: Array<JsonWebKey & { kid?: string }> } | null = null;

async function getGitHubJwks(): Promise<Array<JsonWebKey & { kid?: string }>> {
  if (cachedJwks && Date.now() - cachedJwks.fetchedAt < JWKS_CACHE_MS) {
    return cachedJwks.keys;
  }

  const res = await fetch(GITHUB_JWKS_URL, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to fetch GitHub OIDC JWKS (${res.status})`);
  }
  const data = (await res.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
  if (!Array.isArray(data?.keys) || data.keys.length === 0) {
    throw new Error('GitHub OIDC JWKS response returned no keys');
  }
  cachedJwks = { fetchedAt: Date.now(), keys: data.keys };
  return data.keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

function normalizeOrigin(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function getAllowedOidcAudiences(requestOrigin?: string): Set<string> {
  const out = new Set<string>();
  const candidates = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_API_BASE_URL,
    process.env.NEXTAUTH_URL,
    requestOrigin,
  ];
  for (const c of candidates) {
    if (!c) continue;
    const trimmed = c.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    out.add(trimmed.toLowerCase());
    const origin = normalizeOrigin(trimmed);
    if (origin) out.add(origin);
  }
  return out;
}

/**
 * Cryptographically verifies a GitHub Actions OIDC JWT against GitHub's JWKS.
 */
export async function verifyGitHubOidcToken(
  token: string,
  allowedAudiences: Set<string>,
  jwksOverride?: Array<JsonWebKey & { kid?: string }>
): Promise<{ valid: true; claims: GitHubOidcClaims } | { valid: false; error: string }> {
  try {
    const parts = token.trim().split('.');
    if (parts.length !== 3) {
      return { valid: false, error: 'Malformed JWT token' };
    }

    const [headerB64, payloadB64, sigB64] = parts;
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
    if (header.alg !== 'RS256' || !header.kid) {
      return { valid: false, error: 'Unsupported OIDC JWT algorithm or missing kid' };
    }

    const jwks = jwksOverride || (await getGitHubJwks());
    const matchedJwk = jwks.find((k) => k.kid === header.kid);
    if (!matchedJwk) {
      // Force refresh once in case keys just rotated
      if (!jwksOverride) {
        cachedJwks = null;
        const fresh = await getGitHubJwks();
        const retryJwk = fresh.find((k) => k.kid === header.kid);
        if (!retryJwk) {
          return { valid: false, error: 'Unknown GitHub OIDC signing key ID' };
        }
        return verifyWithKey(headerB64, payloadB64, sigB64, retryJwk, allowedAudiences);
      }
      return { valid: false, error: 'Unknown OIDC signing key ID' };
    }

    return verifyWithKey(headerB64, payloadB64, sigB64, matchedJwk, allowedAudiences);
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'OIDC token verification failed',
    };
  }
}

function verifyWithKey(
  headerB64: string,
  payloadB64: string,
  sigB64: string,
  jwk: JsonWebKey,
  allowedAudiences: Set<string>
): { valid: true; claims: GitHubOidcClaims } | { valid: false; error: string } {
  const pubKey = createPublicKey({ key: jwk, format: 'jwk' });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const sigNorm = sigB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigBuf = Buffer.from(
    sigNorm.padEnd(sigNorm.length + ((4 - (sigNorm.length % 4)) % 4), '='),
    'base64'
  );

  const ok = verify('RSA-SHA256', signingInput, pubKey, sigBuf);
  if (!ok) {
    return { valid: false, error: 'Invalid GitHub OIDC signature' };
  }

  const claims = decodeBase64UrlJson<GitHubOidcClaims>(payloadB64);
  if (claims.iss !== GITHUB_OIDC_ISSUER) {
    return { valid: false, error: 'Unexpected OIDC issuer' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || nowSec >= claims.exp) {
    return { valid: false, error: 'GitHub OIDC token expired' };
  }
  if (typeof claims.nbf === 'number' && nowSec + 30 < claims.nbf) {
    return { valid: false, error: 'GitHub OIDC token not yet valid' };
  }

  const audList = Array.isArray(claims.aud)
    ? claims.aud.map((a) => String(a).trim().replace(/\/+$/, '').toLowerCase())
    : claims.aud
      ? [String(claims.aud).trim().replace(/\/+$/, '').toLowerCase()]
      : [];

  if (allowedAudiences.size > 0 && !audList.some((a) => allowedAudiences.has(a))) {
    return { valid: false, error: 'OIDC token audience mismatch' };
  }

  if (!claims.repository) {
    return { valid: false, error: 'OIDC token missing repository claim' };
  }

  return { valid: true, claims };
}
