import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/db_connect';
import WebServer from '@/lib/models/WebServer';
import SurgeConfig from '@/lib/models/SurgeConfig';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { z } from 'zod';
import { objectIdSchema } from '@/lib/validation/schemas';
import { parseJsonBody } from '@/lib/auth/session';
import { computeHistoricalTelemetry } from '@/lib/monitoring/forecaster';
import { applyRateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

const monitorSettingsSchema = z.object({
  checkIntervalMinutes: z.number().int().min(1).max(60).optional(),
  baselineInterval: z.number().int().min(1).max(60).optional(),
  useBlackboxProbe: z.boolean().optional(),
  telegramEnabled: z.boolean().optional(),
  telegramChatId: z.string().trim().max(64).optional(),
  alertOnHighLatency: z.boolean().optional(),
  latencyThresholdMs: z.number().int().min(100).max(30000).optional(),
  alertOnSslExpiry: z.boolean().optional(),
  sslExpiryAlertDays: z.number().int().min(1).max(90).optional(),
  readinessChecks: z
    .object({
      cdn: z.boolean(),
      compression: z.boolean(),
      protocol: z.boolean(),
      cacheHeaders: z.boolean(),
      sslExpiry: z.boolean(),
    })
    .optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user || !session.user.email) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const rl = await applyRateLimit(req, {
      windowMs: 60_000,
      maxRequests: 60,
      keyPrefix: 'rl:mon:config-get',
      identifier: session.user.email,
    });
    if (rl.response) return rl.response;

    const { id } = await params;
    const idCheck = objectIdSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json({ message: 'Invalid monitor ID' }, { status: 400 });
    }

    await dbConnect();

    const server = await WebServer.findOne({ _id: idCheck.data, ownerEmail: session.user.email });
    if (!server) {
      return NextResponse.json({ message: 'Monitor not found' }, { status: 404 });
    }

    const config = await SurgeConfig.findOneAndUpdate(
      { monitorId: idCheck.data, ownerEmail: session.user.email },
      {
        $setOnInsert: {
          monitorId: idCheck.data,
          ownerEmail: session.user.email,
          checkIntervalMinutes: 5,
          baselineInterval: 5,
          useBlackboxProbe: true,
          telegramEnabled: true,
          telegramChatId: '',
          alertOnHighLatency: true,
          latencyThresholdMs: 1500,
          alertOnSslExpiry: true,
          sslExpiryAlertDays: 14,
          readinessChecks: {
            cdn: true,
            compression: true,
            protocol: true,
            cacheHeaders: true,
            sslExpiry: true,
          },
        },
      },
      { upsert: true, new: true }
    );

    const telemetry = await computeHistoricalTelemetry(idCheck.data, server.url).catch(() => null);

    return NextResponse.json({
      config,
      telemetry,
      integrations: {
        blackboxConfigured: Boolean((process.env.BLACKBOX_URL || '').trim()),
        prometheusConfigured: Boolean((process.env.PROMETHEUS_URL || '').trim()),
      },
    });
  } catch (err) {
    console.error('GET monitor config error:', err);
    return NextResponse.json({ message: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user || !session.user.email) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const rl = await applyRateLimit(req, {
      windowMs: 60_000,
      maxRequests: 30,
      keyPrefix: 'rl:mon:config-mut',
      identifier: session.user.email,
    });
    if (rl.response) return rl.response;

    const { id } = await params;
    const idCheck = objectIdSchema.safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json({ message: 'Invalid monitor ID' }, { status: 400 });
    }

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json({ message: 'Invalid JSON request body' }, { status: 400 });
    }

    const validationResult = monitorSettingsSchema.safeParse(parsedBody.data);
    if (!validationResult.success) {
      return NextResponse.json(
        { message: 'Validation failed', errors: validationResult.error.issues },
        { status: 400 }
      );
    }

    await dbConnect();

    const server = await WebServer.findOne({ _id: idCheck.data, ownerEmail: session.user.email });
    if (!server) {
      return NextResponse.json({ message: 'Monitor not found' }, { status: 404 });
    }

    const updateFields = { ...validationResult.data };
    if (updateFields.checkIntervalMinutes !== undefined) {
      updateFields.baselineInterval = updateFields.checkIntervalMinutes;
    } else if (updateFields.baselineInterval !== undefined) {
      updateFields.checkIntervalMinutes = updateFields.baselineInterval;
    }

    const config = await SurgeConfig.findOneAndUpdate(
      { monitorId: idCheck.data, ownerEmail: session.user.email },
      {
        $set: updateFields,
        $setOnInsert: {
          monitorId: idCheck.data,
          ownerEmail: session.user.email,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    return NextResponse.json({
      success: true,
      message: 'Monitor alert settings saved',
      config,
    });
  } catch (err) {
    console.error('POST monitor config error:', err);
    return NextResponse.json({ message: 'Internal server error' }, { status: 500 });
  }
}
