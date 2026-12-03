import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { safeTimingEqual } from '@/lib/auth/session';
import { consumeEphemeralRuntimeEnv, purgeEphemeralRuntimeEnv } from '@/lib/abtest/runtimeEnv';

export const dynamic = 'force-dynamic';

const runIdSchema = z.string().uuid();

function authorizeEnvBridge(req: NextRequest, allowFetchToken: boolean): boolean {
  const seekToken = (process.env.SEEK_API_TOKEN || '').trim();
  const fetchToken = (process.env.AB_SANDBOX_ENV_FETCH_TOKEN || '').trim();
  const incoming = (req.headers.get('x-ab-env-token') || req.headers.get('x-seek-api-token') || '').trim();
  if (!incoming) return false;

  if (allowFetchToken && fetchToken && safeTimingEqual(incoming, fetchToken)) {
    return true;
  }
  if (seekToken && safeTimingEqual(incoming, seekToken)) {
    return true;
  }
  return false;
}

/**
 * Single-use atomic retrieval of encrypted ephemeral runtime env vars for an active A/B run.
 * Immediately deletes the key from Redis upon consumption.
 */
export async function GET(req: NextRequest) {
  if (!authorizeEnvBridge(req, true)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const runIdParam = req.nextUrl.searchParams.get('runId');
  const parsed = runIdSchema.safeParse(runIdParam);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid runId' }, { status: 400 });
  }

  try {
    const env = await consumeEphemeralRuntimeEnv(parsed.data);
    return NextResponse.json(
      {
        hasEnv: Boolean(env && Object.keys(env).length > 0),
        env: env || {},
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch (err) {
    console.error('GET /api/abtest/runtime-env error:', err);
    return NextResponse.json({ error: 'Failed to retrieve runtime env' }, { status: 500 });
  }
}

/**
 * Explicit expiry hook called when workflow completes or aborts early.
 */
export async function DELETE(req: NextRequest) {
  if (!authorizeEnvBridge(req, false)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const runIdParam = req.nextUrl.searchParams.get('runId');
  const parsed = runIdSchema.safeParse(runIdParam);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid runId' }, { status: 400 });
  }

  await purgeEphemeralRuntimeEnv(parsed.data);
  return NextResponse.json({ purged: true }, { status: 200 });
}
