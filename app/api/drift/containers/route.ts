import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { listLiveContainers } from '@/lib/drift/engine';
import { applyRateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || !session.user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const rl = await applyRateLimit(req, {
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'rl:drift:containers',
    identifier: session.user.email,
  });
  if (rl.response) return rl.response;

  const result = await listLiveContainers({
    email: session.user.email,
    username: session.user.username,
  });
  return NextResponse.json(result);
}
