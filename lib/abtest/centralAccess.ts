import dbConnect from '@/lib/db_connect';
import CentralRunnerAccess from '@/lib/models/CentralRunnerAccess';

const DEFAULT_ADMIN_USERNAMES = ['ojaswi1234'];

export function isDriftSeekAdmin(email?: string | null, username?: string | null): boolean {
  const normEmail = (email || '').trim().toLowerCase();
  const normUser = (username || '').trim().toLowerCase();

  const configuredEmails = (process.env.DRIFTSEEK_ADMIN_EMAILS || process.env.ADMIN_EMAIL || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (normEmail && configuredEmails.includes(normEmail)) {
    return true;
  }

  const configuredUsers = (process.env.DRIFTSEEK_ADMIN_GITHUB_USERNAMES || '')
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);

  const allowedUsers =
    configuredUsers.length > 0 ? configuredUsers : DEFAULT_ADMIN_USERNAMES;

  return Boolean(normUser && allowedUsers.includes(normUser));
}

export async function getUserCentralAccess(
  email?: string | null,
  username?: string | null
): Promise<{
  isAdmin: boolean;
  hasActiveGrant: boolean;
  activeGrant: {
    _id: string;
    approvedDurationHours: number;
    approvedAt?: string;
    expiresAt: string;
    reviewedByEmail?: string;
    reviewNote?: string;
  } | null;
}> {
  const isAdmin = isDriftSeekAdmin(email, username);
  const normEmail = (email || '').trim().toLowerCase();
  if (!normEmail) {
    return { isAdmin, hasActiveGrant: isAdmin, activeGrant: null };
  }

  await dbConnect();
  const now = new Date();
  const grantDoc = await CentralRunnerAccess.findOne({
    requesterEmail: normEmail,
    status: 'approved',
    expiresAt: { $gt: now },
  })
    .sort({ expiresAt: -1 })
    .lean<{
      _id: unknown;
      approvedDurationHours?: number;
      requestedDurationHours?: number;
      approvedAt?: Date;
      expiresAt: Date;
      reviewedByEmail?: string;
      reviewNote?: string;
    } | null>();

  if (!grantDoc) {
    return { isAdmin, hasActiveGrant: isAdmin, activeGrant: null };
  }

  return {
    isAdmin,
    hasActiveGrant: true,
    activeGrant: {
      _id: String(grantDoc._id),
      approvedDurationHours: Number(grantDoc.approvedDurationHours || grantDoc.requestedDurationHours || 24),
      approvedAt: grantDoc.approvedAt ? new Date(grantDoc.approvedAt).toISOString() : undefined,
      expiresAt: new Date(grantDoc.expiresAt).toISOString(),
      reviewedByEmail: grantDoc.reviewedByEmail || undefined,
      reviewNote: grantDoc.reviewNote || undefined,
    },
  };
}
