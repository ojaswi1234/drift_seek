import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { z } from 'zod';
import dbConnect from '@/lib/db_connect';
import CentralRunnerAccess from '@/lib/models/CentralRunnerAccess';
import { getUserCentralAccess, isDriftSeekAdmin } from '@/lib/abtest/centralAccess';
import {
  clearCentralAdminToken,
  getCentralTokenStatus,
  storeCentralAdminToken,
} from '@/lib/abtest/centralTokenManager';
import { getGitHubAccessToken, parseJsonBody } from '@/lib/auth/session';
import { rateLimit } from '@/lib/rateLimiter';

const createRequestSchema = z.object({
  durationHours: z.coerce.number().int().min(1).max(720),
  reason: z.string().trim().min(5, 'Please provide a brief reason (min 5 chars)').max(500),
  targetRepoHint: z.string().trim().max(200).optional(),
});

const adminActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.enum(['approve', 'reject', 'revoke']),
    requestId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid requestId'),
    approvedDurationHours: z.coerce.number().int().min(1).max(720).optional(),
    reviewNote: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.enum(['link-admin-vault', 'unlink-admin-vault']),
  }),
]);

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    await dbConnect();
    const email = session.user.email.trim().toLowerCase();
    const username = session.user.username || '';
    const access = await getUserCentralAccess(email, username);

    const myRequests = await CentralRunnerAccess.find({ requesterEmail: email })
      .sort({ createdAt: -1 })
      .limit(15)
      .lean();

    let adminQueue: unknown[] = [];
    let centralTokenStatus = null;

    if (access.isAdmin) {
      adminQueue = await CentralRunnerAccess.find({})
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      centralTokenStatus = await getCentralTokenStatus();
    }

    return NextResponse.json({
      success: true,
      profile: {
        name: session.user.name || '',
        email: session.user.email,
        username,
        image: session.user.image || '',
        hasWorkflowScope: Boolean(session.user.hasWorkflowScope),
      },
      isAdmin: access.isAdmin,
      hasActiveGrant: access.hasActiveGrant,
      activeGrant: access.activeGrant,
      myRequests,
      ...(access.isAdmin ? { adminQueue, centralTokenStatus } : {}),
    });
  } catch (err) {
    console.error('GET /api/profile/central-access error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to load profile and central runner access status' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await rateLimit(req, {
      windowMs: 60_000,
      maxRequests: 10,
      keyPrefix: 'rl:profile:access',
      identifier: session.user.email,
    });
    if (!rl.success) {
      return NextResponse.json({ success: false, error: 'Too Many Requests' }, { status: 429 });
    }

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
    }

    const validation = createRequestSchema.safeParse(parsedBody.data);
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          error: validation.error.issues[0]?.message || 'Invalid request input',
        },
        { status: 400 }
      );
    }

    await dbConnect();
    const email = session.user.email.trim().toLowerCase();

    const existingPending = await CentralRunnerAccess.findOne({
      requesterEmail: email,
      status: 'pending',
    }).lean();

    if (existingPending) {
      return NextResponse.json(
        {
          success: false,
          error: 'You already have a pending Central Runner access request awaiting review.',
        },
        { status: 409 }
      );
    }

    const created = await CentralRunnerAccess.create({
      requesterEmail: email,
      requesterUsername: session.user.username || '',
      requesterName: session.user.name || '',
      requestedDurationHours: validation.data.durationHours,
      reason: validation.data.reason,
      targetRepoHint: validation.data.targetRepoHint || '',
      status: 'pending',
    });

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (err) {
    console.error('POST /api/profile/central-access error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to submit Central Runner access request' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    if (!isDriftSeekAdmin(session.user.email, session.user.username)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Admin privileges required' },
        { status: 403 }
      );
    }

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
    }

    const validation = adminActionSchema.safeParse(parsedBody.data);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, error: validation.error.issues[0]?.message || 'Invalid action payload' },
        { status: 400 }
      );
    }

    const body = validation.data;

    if (body.action === 'link-admin-vault') {
      const accessToken = await getGitHubAccessToken(req);
      if (!accessToken) {
        return NextResponse.json(
          { success: false, error: 'No active GitHub session token found to link.' },
          { status: 401 }
        );
      }

      // Verify the admin's session token can actually access ojaswi1234/drift_seek Actions
      const repoRes = await fetch('https://api.github.com/repos/ojaswi1234/drift_seek', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github.v3+json',
        },
        cache: 'no-store',
      });
      if (!repoRes.ok) {
        return NextResponse.json(
          {
            success: false,
            error: 'Current GitHub account cannot access ojaswi1234/drift_seek.',
          },
          { status: 403 }
        );
      }
      const repoJson = (await repoRes.json()) as {
        permissions?: { admin?: boolean; push?: boolean; maintain?: boolean };
      };
      if (!repoJson.permissions?.push && !repoJson.permissions?.admin && !repoJson.permissions?.maintain) {
        return NextResponse.json(
          {
            success: false,
            error: 'GitHub account lacks write permission on ojaswi1234/drift_seek.',
          },
          { status: 403 }
        );
      }

      await storeCentralAdminToken(
        accessToken,
        session.user.email,
        session.user.username || undefined
      );
      const tokenStatus = await getCentralTokenStatus();
      return NextResponse.json({ success: true, centralTokenStatus: tokenStatus });
    }

    if (body.action === 'unlink-admin-vault') {
      await clearCentralAdminToken();
      const tokenStatus = await getCentralTokenStatus();
      return NextResponse.json({ success: true, centralTokenStatus: tokenStatus });
    }

    if (body.action !== 'approve' && body.action !== 'reject' && body.action !== 'revoke') {
      return NextResponse.json({ success: false, error: 'Unsupported action' }, { status: 400 });
    }

    await dbConnect();
    const doc = await CentralRunnerAccess.findById(body.requestId);
    if (!doc) {
      return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 });
    }

    const now = new Date();
    doc.reviewedByEmail = session.user.email.trim().toLowerCase();
    doc.reviewedAt = now;
    if (body.reviewNote !== undefined) {
      doc.reviewNote = body.reviewNote;
    }

    if (body.action === 'approve') {
      const hours = body.approvedDurationHours || doc.requestedDurationHours || 24;
      doc.status = 'approved';
      doc.approvedDurationHours = hours;
      doc.approvedAt = now;
      doc.expiresAt = new Date(now.getTime() + hours * 60 * 60 * 1000);
    } else if (body.action === 'reject') {
      doc.status = 'rejected';
      doc.expiresAt = undefined;
    } else {
      doc.status = 'revoked';
      doc.expiresAt = now;
    }

    await doc.save();
    return NextResponse.json({ success: true, data: doc });
  } catch (err) {
    console.error('PATCH /api/profile/central-access error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to update Central Runner access request' },
      { status: 500 }
    );
  }
}
