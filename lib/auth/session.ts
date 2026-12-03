import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { getAuthSecret } from '@/lib/auth/secret';

export async function refreshGitHubOAuthToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAtMs?: number;
} | null> {
  const clientId = (process.env.GITHUB_ID || '').trim();
  const clientSecret = (process.env.GITHUB_SECRET || '').trim();
  if (!clientId || !clientSecret || !refreshToken) return null;

  try {
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!data?.access_token) return null;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAtMs:
        typeof data.expires_in === 'number' && data.expires_in > 0
          ? Date.now() + data.expires_in * 1000
          : undefined,
    };
  } catch {
    return null;
  }
}

export async function getGitHubAccessToken(req: NextRequest | Request): Promise<string | null> {
  const secret = getAuthSecret();

  for (const secureCookie of [false, true]) {
    try {
      const token = await getToken({
        req: req as NextRequest,
        secret,
        secureCookie,
      });
      if (
        typeof token?.accessTokenExpiresAt === 'number' &&
        Date.now() >= token.accessTokenExpiresAt - 60_000 &&
        typeof token?.refreshToken === 'string' &&
        token.refreshToken
      ) {
        const refreshed = await refreshGitHubOAuthToken(token.refreshToken);
        if (refreshed?.accessToken) {
          return refreshed.accessToken;
        }
      }
      if (typeof token?.accessToken === 'string' && token.accessToken) {
        return token.accessToken;
      }
    } catch {
      // Try next cookie variant
    }
  }

  return null;
}

export function safeTimingEqual(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export async function parseJsonBody<T = unknown>(
  req: Request
): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    const data = (await req.json()) as T;
    if (!data || typeof data !== 'object') {
      return { ok: false };
    }
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}
