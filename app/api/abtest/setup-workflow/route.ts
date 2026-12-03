import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { z } from 'zod';
import { getGitHubAccessToken, parseJsonBody } from '@/lib/auth/session';
import { rateLimit } from '@/lib/rateLimiter';
import {
  CALLER_WORKFLOW_PATH,
  CALLER_WORKFLOW_YAML,
} from '@/lib/abtest/callerWorkflowTemplate';

const setupSchema = z.object({
  owner: z.string().trim().regex(/^[a-zA-Z0-9_.-]+$/),
  repo: z.string().trim().regex(/^[a-zA-Z0-9_.-]+$/),
});

const SETUP_BRANCH = 'chore/driftseek-ab-runner';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const accessToken = await getGitHubAccessToken(req);

    if (!session?.user?.email || !accessToken) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await rateLimit(req, {
      windowMs: 60_000,
      maxRequests: 15,
      keyPrefix: 'rl:ab:setup',
      identifier: session.user.email,
    });
    if (!rl.success) {
      return NextResponse.json({ success: false, error: 'Too Many Requests' }, { status: 429 });
    }

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
    }

    const validation = setupSchema.safeParse(parsedBody.data);
    if (!validation.success) {
      return NextResponse.json({ success: false, error: 'Invalid owner or repo' }, { status: 400 });
    }

    const { owner, repo } = validation.data;
    if (owner === '.' || owner === '..' || repo === '.' || repo === '..') {
      return NextResponse.json({ success: false, error: 'Invalid owner or repo' }, { status: 400 });
    }

    const ghHeaders = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
    };

    const repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { headers: ghHeaders, cache: 'no-store' }
    );
    if (!repoRes.ok) {
      return NextResponse.json(
        { success: false, error: 'Repository not found or access denied' },
        { status: repoRes.status === 404 ? 404 : 403 }
      );
    }

    const repoData = (await repoRes.json()) as {
      default_branch?: string;
      permissions?: { admin?: boolean; maintain?: boolean; push?: boolean };
    };
    if (!repoData.permissions?.push && !repoData.permissions?.admin && !repoData.permissions?.maintain) {
      return NextResponse.json(
        { success: false, error: 'Write access to this repository is required to open a setup PR.' },
        { status: 403 }
      );
    }

    const defaultBranch = repoData.default_branch || 'main';

    // Check if workflow already exists on default branch
    const existingRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${CALLER_WORKFLOW_PATH}?ref=${encodeURIComponent(defaultBranch)}`,
      { headers: ghHeaders, cache: 'no-store' }
    );
    if (existingRes.ok) {
      return NextResponse.json({
        success: true,
        alreadyInstalled: true,
        message: 'DriftSeek workflow is already installed on the default branch.',
      });
    }

    // Get base branch commit SHA
    const refRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
      { headers: ghHeaders, cache: 'no-store' }
    );
    if (!refRes.ok) {
      return NextResponse.json(
        { success: false, error: `Could not resolve base branch "${defaultBranch}".` },
        { status: 400 }
      );
    }
    const refData = (await refRes.json()) as { object?: { sha?: string } };
    const baseSha = refData?.object?.sha;
    if (!baseSha) {
      return NextResponse.json({ success: false, error: 'Missing base commit SHA.' }, { status: 400 });
    }

    // Create setup branch (ignore 422 if branch already exists)
    const createBranchRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
      {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({
          ref: `refs/heads/${SETUP_BRANCH}`,
          sha: baseSha,
        }),
      }
    );
    if (!createBranchRes.ok && createBranchRes.status !== 422) {
      const msg = await createBranchRes.text();
      return NextResponse.json(
        { success: false, error: `Failed to create setup branch (${createBranchRes.status}): ${msg.slice(0, 150)}` },
        { status: createBranchRes.status }
      );
    }

    // Check if workflow file already exists on the setup branch so we include its sha when updating
    let existingFileSha: string | undefined;
    const branchFileRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${CALLER_WORKFLOW_PATH}?ref=${encodeURIComponent(SETUP_BRANCH)}`,
      { headers: ghHeaders, cache: 'no-store' }
    );
    if (branchFileRes.ok) {
      const fileJson = (await branchFileRes.json()) as { sha?: string };
      existingFileSha = fileJson?.sha;
    }

    const putRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${CALLER_WORKFLOW_PATH}`,
      {
        method: 'PUT',
        headers: ghHeaders,
        body: JSON.stringify({
          message: 'ci: add DriftSeek personal-account A/B runner workflow',
          content: Buffer.from(CALLER_WORKFLOW_YAML, 'utf8').toString('base64'),
          branch: SETUP_BRANCH,
          ...(existingFileSha ? { sha: existingFileSha } : {}),
        }),
      }
    );

    if (!putRes.ok) {
      const putErr = await putRes.text();
      const missingWorkflowScope =
        putRes.status === 403 ||
        putRes.status === 404 ||
        /workflow/i.test(putErr);
      return NextResponse.json(
        {
          success: false,
          needsWorkflowScope: missingWorkflowScope,
          error: missingWorkflowScope
            ? 'GitHub denied creating `.github/workflows/driftseek-ab.yml`. Reconnect GitHub to grant the `workflow` OAuth scope, then try again.'
            : `Failed to commit workflow (${putRes.status}): ${putErr.slice(0, 180)}`,
        },
        { status: putRes.status }
      );
    }

    // Open or locate existing PR
    const prRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
      {
        method: 'POST',
        headers: ghHeaders,
        body: JSON.stringify({
          title: 'ci: add DriftSeek personal-account A/B benchmark workflow',
          head: SETUP_BRANCH,
          base: defaultBranch,
          body: [
            '## DriftSeek A/B Benchmark Runner',
            '',
            'This lightweight caller workflow executes multi-platform A/B benchmarks directly inside your own GitHub Actions account using your own runner quota.',
            '',
            '- **Untrusted benchmark job:** `permissions: {}` inside Docker sandbox',
            '- **Evaluator & reporting job:** Uses short-lived GitHub OIDC (`id-token: write`) — **zero shared secrets or manual tokens required**',
          ].join('\n'),
        }),
      }
    );

    if (prRes.ok) {
      const prJson = (await prRes.json()) as { html_url?: string; number?: number };
      return NextResponse.json({
        success: true,
        alreadyInstalled: false,
        prUrl: prJson.html_url,
        prNumber: prJson.number,
      });
    }

    // Check if an open PR already exists from SETUP_BRANCH
    const listPrRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?head=${encodeURIComponent(`${owner}:${SETUP_BRANCH}`)}&state=open`,
      { headers: ghHeaders, cache: 'no-store' }
    );
    if (listPrRes.ok) {
      const prs = (await listPrRes.json()) as Array<{ html_url?: string; number?: number }>;
      if (Array.isArray(prs) && prs[0]?.html_url) {
        return NextResponse.json({
          success: true,
          alreadyInstalled: false,
          prUrl: prs[0].html_url,
          prNumber: prs[0].number,
        });
      }
    }

    return NextResponse.json({
      success: true,
      alreadyInstalled: false,
      prUrl: `https://github.com/${owner}/${repo}/compare/${defaultBranch}...${SETUP_BRANCH}`,
    });
  } catch (err) {
    console.error('POST /api/abtest/setup-workflow error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to create DriftSeek workflow setup PR' },
      { status: 500 }
    );
  }
}
