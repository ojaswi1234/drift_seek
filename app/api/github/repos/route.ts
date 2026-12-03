import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { NextRequest, NextResponse } from 'next/server';
import { getGitHubAccessToken } from '@/lib/auth/session';
import { applyRateLimit } from '@/lib/rateLimiter';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  const accessToken = await getGitHubAccessToken(req);

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized: please sign in.' }, { status: 401 });
  }

  if (!accessToken) {
    return NextResponse.json(
      { error: 'GitHub access token missing. Please sign out and sign in again with GitHub.' },
      { status: 401 }
    );
  }

  const rl = await applyRateLimit(req, {
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'rl:gh:repos',
    identifier: session.user?.email || session.user?.username || undefined,
  });
  if (rl.response) return rl.response;

  try {
    const allRepos: unknown[] = [];
    for (let page = 1; page <= 3; page++) {
      const res = await fetch(
        `https://api.github.com/user/repos?per_page=100&page=${page}&sort=updated`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/vnd.github.v3+json',
          },
        }
      );

      if (!res.ok) {
        return NextResponse.json(
          { error: 'Failed to fetch repositories from GitHub' },
          { status: res.status }
        );
      }

      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) break;
      allRepos.push(...data);
      if (data.length < 100) break;
    }

    return NextResponse.json(allRepos);
  } catch (error) {
    console.error('GET /api/github/repos error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
