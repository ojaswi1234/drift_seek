import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { z } from 'zod';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { getGitHubAccessToken, parseJsonBody } from '@/lib/auth/session';
import {
  compareDrift,
  inspectLiveContainer,
  LiveContainerConfig,
  parseComposeConfig,
  parseDockerfileConfig,
  parseRawInspectPayload,
  redactSpecForResponse,
} from '@/lib/drift/engine';
import { sendTelegramAlert } from '@/lib/mailer';
import { applyRateLimit } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

const SAFE_SEGMENT = /^[a-zA-Z0-9_.-]+$/;
const SAFE_BRANCH = /^(?!-)(?!.*\.\.)[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/;
const SAFE_FILE_PATH = /^(?!\/)(?!.*\.\.)[a-zA-Z0-9_./@-]+$/;
const SAFE_CONTAINER_ID = /^[a-zA-Z0-9_.-]+$/;

const driftCheckSchema = z
  .object({
    owner: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => v !== '.' && v !== '..' && SAFE_SEGMENT.test(v), 'Invalid owner'),
    repo: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => v !== '.' && v !== '..' && SAFE_SEGMENT.test(v), 'Invalid repo'),
    branch: z.string().trim().min(1).max(200).regex(SAFE_BRANCH, 'Invalid branch name'),
    filePath: z
      .string()
      .trim()
      .min(1)
      .max(250)
      .regex(SAFE_FILE_PATH, 'Invalid file path')
      .default('Dockerfile'),
    containerId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(SAFE_CONTAINER_ID, 'Invalid container ID')
      .optional(),
    inspectJson: z.string().max(512 * 1024, 'docker inspect payload exceeds 512KB').optional(),
    serviceName: z.string().trim().max(100).optional(),
    alertOnDrift: z.boolean().optional(),
    telegramChatId: z.string().trim().max(64).optional(),
  })
  .refine((d) => Boolean(d.containerId || d.inspectJson?.trim()), {
    message: 'Either containerId or inspectJson snapshot must be provided.',
  });

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const accessToken = await getGitHubAccessToken(req);

    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!accessToken) {
      return NextResponse.json(
        { error: 'GitHub access token missing. Please sign out and sign in again with GitHub.' },
        { status: 401 }
      );
    }

    const rl = await applyRateLimit(req, {
      windowMs: 60_000,
      maxRequests: 20,
      keyPrefix: 'rl:drift:check',
      identifier: session.user.email,
    });
    if (rl.response) return rl.response;

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const validation = driftCheckSchema.safeParse(parsedBody.data);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.error.issues },
        { status: 400 }
      );
    }

    const {
      owner,
      repo,
      branch,
      filePath,
      containerId,
      inspectJson,
      serviceName,
      alertOnDrift,
      telegramChatId,
    } = validation.data;

    // 1. Obtain live container spec (from user-provided docker inspect JSON or user-owned Docker daemon)
    let live: LiveContainerConfig;
    let sourceMode: 'snapshot' | 'daemon' = 'daemon';
    if (inspectJson?.trim()) {
      sourceMode = 'snapshot';
      try {
        const parsedSnapshot = JSON.parse(inspectJson);
        live = parseRawInspectPayload(parsedSnapshot);
      } catch (snapErr) {
        return NextResponse.json(
          {
            error:
              snapErr instanceof Error
                ? snapErr.message
                : 'Invalid docker inspect JSON snapshot.',
          },
          { status: 400 }
        );
      }
    } else {
      try {
        live = await inspectLiveContainer(containerId!, {
          email: session.user.email,
          username: session.user.username,
        });
      } catch (dockerErr) {
        const msg =
          dockerErr instanceof Error
            ? dockerErr.message
            : 'Failed to inspect live Docker container.';
        const status = msg.startsWith('Forbidden:') ? 403 : 503;
        return NextResponse.json({ error: msg }, { status });
      }
    }

    // 2. Fetch official config file from GitHub using user's own OAuth token
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const ghUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo
    )}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;

    const ghRes = await fetch(ghUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (!ghRes.ok) {
      const msg =
        ghRes.status === 404
          ? `File "${filePath}" not found on branch "${branch}" in ${owner}/${repo}.`
          : `Failed to fetch "${filePath}" from GitHub (${ghRes.status}).`;
      return NextResponse.json({ error: msg }, { status: ghRes.status });
    }

    const ghData = (await ghRes.json()) as { content?: string; encoding?: string; type?: string };
    if (ghData.type !== 'file' || typeof ghData.content !== 'string') {
      return NextResponse.json(
        { error: `"${filePath}" is not a readable file in GitHub.` },
        { status: 400 }
      );
    }

    const fileContent = Buffer.from(ghData.content, 'base64').toString('utf8');
    const isCompose = /\.ya?ml$/i.test(filePath);
    const gitSpec = isCompose
      ? parseComposeConfig(fileContent, serviceName || undefined, {
          name: live.name,
          image: live.image,
        })
      : parseDockerfileConfig(fileContent);

    // 3. Compare GitHub official config vs Live Docker container (sensitive values redacted)
    const report = compareDrift(live, gitSpec);

    // Never route user drift alerts to global TELEGRAM_CHAT_ID — require explicit per-user chat ID
    let alertSent = false;
    let alertNote: string | undefined;
    if (alertOnDrift && report.status === 'DRIFT_DETECTED') {
      const cleanChatId = (telegramChatId || '').trim();
      if (!cleanChatId) {
        alertNote = 'Telegram alert skipped: enter your personal Telegram Chat ID to avoid cross-tenant alerts.';
      } else {
        const summaryLines = report.drifts
          .slice(0, 5)
          .map((d) => `${d.key}: ${d.expected} -> ${d.actual}`)
          .join('; ');
        await sendTelegramAlert({
          url: `https://github.com/${owner}/${repo}/blob/${branch}/${filePath}`,
          reason: `${report.driftCount} drift(s) on container ${live.name}: ${summaryLines}`,
          ownerEmail: session.user.email,
          status: 'down',
          title: `🚨 <b>CONFIGURATION DRIFT DETECTED (${live.name})</b>`,
          chatId: cleanChatId,
        })
          .then((r) => {
            alertSent = Boolean(r.success);
          })
          .catch((err) => {
            console.warn('Drift Telegram alert failed:', err);
            alertNote = 'Telegram delivery failed. Verify your chat ID and bot permissions.';
          });
      }
    }

    return NextResponse.json({
      success: true,
      sourceMode,
      repo: `${owner}/${repo}`,
      branch,
      filePath,
      checkedAt: new Date().toISOString(),
      alertSent,
      alertNote,
      report,
      gitSpec: redactSpecForResponse(gitSpec),
      live: {
        id: live.id,
        name: live.name,
        image: live.image,
        running: live.running,
        ports: live.ports,
        workdir: live.workdir,
        memoryLimitMb: live.memoryLimitMb,
        cpus: live.cpus,
        envCount: Object.keys(live.env).length,
      },
    });
  } catch (err) {
    console.error('POST /api/drift/check error:', err);
    return NextResponse.json({ error: 'Drift detection check failed' }, { status: 500 });
  }
}
