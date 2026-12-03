import { randomUUID } from 'node:crypto';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/db_connect';
import ABTestLogs from '@/lib/models/ABTestLogs';
import { ensureABTestIndexes } from '@/lib/abtest/indexes';
import { getUserCentralAccess } from '@/lib/abtest/centralAccess';
import { resolveCentralTriggerToken } from '@/lib/abtest/centralTokenManager';
import { purgeEphemeralRuntimeEnv, storeEphemeralRuntimeEnv } from '@/lib/abtest/runtimeEnv';
import { parseGitHubRepoUrl, triggerABTestSchema } from '@/lib/validation/schemas';
import { rateLimit } from '@/lib/rateLimiter';
import { getGitHubAccessToken, parseJsonBody } from '@/lib/auth/session';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const accessToken = await getGitHubAccessToken(req);

    if (!session || !session.user?.email || !accessToken) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimitResult = await rateLimit(req, {
      windowMs: 60_000,
      maxRequests: 15,
      keyPrefix: 'rl:ab:trigger',
      identifier: session.user.email,
    });

    const rlHeaders = {
      'X-RateLimit-Limit': rateLimitResult.limit.toString(),
      'X-RateLimit-Remaining': rateLimitResult.remaining.toString(),
      'X-RateLimit-Reset': Math.ceil(rateLimitResult.resetTime / 1000).toString(),
    };

    if (!rateLimitResult.success) {
      return NextResponse.json(
        { success: false, error: 'Too Many Requests', message: 'Rate limit exceeded' },
        {
          status: 429,
          headers: {
            ...rlHeaders,
            'Retry-After': (rateLimitResult.retryAfter || 60).toString(),
          },
        }
      );
    }

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body' },
        { status: 400, headers: rlHeaders }
      );
    }

    const validationResult = triggerABTestSchema.safeParse(parsedBody.data);
    if (!validationResult.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', errors: validationResult.error.issues },
        { status: 400, headers: rlHeaders }
      );
    }

    const { githubUrl, branches, buildCommand, startCommand, testPath, port, gateMode, platform, runtimeEnv } =
      validationResult.data;
    const parsedRepo = parseGitHubRepoUrl(githubUrl);
    if (!parsedRepo) {
      return NextResponse.json(
        { success: false, error: 'Invalid repository owner or name format' },
        { status: 400, headers: rlHeaders }
      );
    }

    const { owner, repo, repoKey, canonicalUrl } = parsedRepo;

    // Verify authenticated user has push/admin/maintain permission on target repository
    const repoAuthRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github.v3+json',
      },
    });

    if (!repoAuthRes.ok) {
      return NextResponse.json(
        { success: false, error: 'Repository not found or access denied' },
        { status: repoAuthRes.status === 404 ? 404 : 403, headers: rlHeaders }
      );
    }

    const repoInfo = (await repoAuthRes.json()) as {
      private?: boolean;
      default_branch?: string;
      permissions?: { admin?: boolean; maintain?: boolean; push?: boolean };
    };

    if (!repoInfo.permissions?.push && !repoInfo.permissions?.admin && !repoInfo.permissions?.maintain) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Write access to the target repository is required' },
        { status: 403, headers: rlHeaders }
      );
    }

    const defaultBranch = repoInfo.default_branch || branches[0];
    const ghUserHeaders = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github.v3+json',
    };

    // Check if personal-account runner workflow is installed in the target repository
    let personalWorkflowFile: 'driftseek-ab.yml' | 'ab-test.yml' | null = null;
    for (const wfName of ['driftseek-ab.yml', 'ab-test.yml'] as const) {
      const wfRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${wfName}`,
        { headers: ghUserHeaders, cache: 'no-store' }
      );
      if (wfRes.ok) {
        personalWorkflowFile = wfName;
        break;
      }
    }

    let dispatchTargetRepo = `${owner}/${repo}`;
    let dispatchRef = defaultBranch;
    let dispatchWorkflowFile: 'driftseek-ab.yml' | 'ab-test.yml' = personalWorkflowFile || 'driftseek-ab.yml';
    let dispatchAuthToken = accessToken;
    let usePersonalRunner = Boolean(personalWorkflowFile);

    if (!usePersonalRunner) {
      // Private repos never execute on the shared central runner
      if (repoInfo.private) {
        return NextResponse.json(
          {
            success: false,
            requiresSetup: true,
            error:
              'Private repositories must run in your own GitHub account. Use "Open Setup PR" to install `.github/workflows/driftseek-ab.yml`.',
          },
          { status: 403, headers: rlHeaders }
        );
      }

      // Public repos without a local workflow require explicit time-bound Central Runner approval
      const centralAccess = await getUserCentralAccess(
        session.user.email,
        session.user.username
      );
      if (!centralAccess.hasActiveGrant) {
        return NextResponse.json(
          {
            success: false,
            requiresSetupOrApproval: true,
            error:
              'Personal-account runner mode is required: click "Open Setup PR" to install `.github/workflows/driftseek-ab.yml` in your repo, or request temporary Central Runner access from your Profile page.',
          },
          { status: 403, headers: rlHeaders }
        );
      }

      const resolvedToken = await resolveCentralTriggerToken();
      if (!resolvedToken.token) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Central Runner is temporarily unconfigured (no GitHub App / Admin Vault / trigger token). Install the workflow in your own repo via "Open Setup PR" or ask admin to link the Central Vault on /profile.',
          },
          { status: 503, headers: rlHeaders }
        );
      }

      dispatchTargetRepo = 'ojaswi1234/drift_seek';
      dispatchRef = 'main';
      dispatchWorkflowFile = 'ab-test.yml';
      dispatchAuthToken = resolvedToken.token;
      usePersonalRunner = false;
    }

    // Trusted server-configured callback base URL (never trust spoofable Origin header)
    const trustedBaseUrl = (
      process.env.APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      process.env.NEXTAUTH_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');

    const [baselineBranch, candidateBranch] = branches;
    const runId = randomUUID();
    const resolvedGateMode = gateMode || 'regression-guard';
    const resolvedPlatform = platform || 'auto';
    const resolvedTestPath = testPath?.trim() || 'auto';

    let hasRuntimeEnv = false;
    if (Array.isArray(runtimeEnv) && runtimeEnv.length > 0) {
      if (usePersonalRunner || repoInfo.private) {
        return NextResponse.json(
          {
            success: false,
            error:
              'For repositories running in your own GitHub Actions account, store credentials directly in your repository GitHub Secrets instead of DriftSeek’s temporary vault.',
          },
          { status: 400, headers: rlHeaders }
        );
      }
      try {
        const storedCount = await storeEphemeralRuntimeEnv(runId, runtimeEnv);
        hasRuntimeEnv = storedCount > 0;
      } catch (envErr) {
        return NextResponse.json(
          {
            success: false,
            error:
              envErr instanceof Error
                ? envErr.message
                : 'Unable to store temporary encrypted runtime env credentials.',
          },
          { status: 400, headers: rlHeaders }
        );
      }
    }

    await dbConnect();
    await ensureABTestIndexes();

    const queuedEntry = {
      runId,
      testedAt: new Date(),
      status: 'queued' as const,
      baselineBranch,
      candidateBranch,
      gateMode: resolvedGateMode,
      ...(resolvedPlatform !== 'auto' ? { platform: resolvedPlatform } : {}),
      testPath: resolvedTestPath,
      passed: false,
      baselineMetrics: {
        requestsPerSecond: 0,
        latencyAverage: 0,
        latency99th: 0,
        successRate: 0,
      },
      candidateMetrics: {
        requestsPerSecond: 0,
        latencyAverage: 0,
        latency99th: 0,
        successRate: 0,
      },
    };

    await ABTestLogs.findOneAndUpdate(
      { ownerEmail: session.user.email, repoKey },
      {
        $setOnInsert: {
          ownerEmail: session.user.email,
          repoKey,
          githubUrl: canonicalUrl,
        },
        $push: {
          abTests: {
            $each: [queuedEntry],
            $slice: -100,
          },
        },
      },
      { upsert: true, new: true }
    );

    const dispatchInputs: Record<string, string> = {
      run_id: runId,
      target_repo: `${owner}/${repo}`,
      baseline_branch: baselineBranch,
      candidate_branch: candidateBranch,
      seek_api_url: trustedBaseUrl,
      gate_mode: resolvedGateMode,
      ...(resolvedPlatform !== 'auto' ? { platform: resolvedPlatform } : {}),
      test_path: resolvedTestPath,
      ...(dispatchWorkflowFile === 'ab-test.yml'
        ? { has_runtime_env: hasRuntimeEnv ? 'true' : 'false' }
        : {}),
      ...(port ? { app_port: String(port) } : {}),
      ...(buildCommand?.trim() ? { build_command: buildCommand.trim() } : {}),
      ...(startCommand?.trim() ? { start_command: startCommand.trim() } : {}),
    };

    const dispatchResponse = await fetch(
      `https://api.github.com/repos/${dispatchTargetRepo}/actions/workflows/${dispatchWorkflowFile}/dispatches`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${dispatchAuthToken}`,
          Accept: 'application/vnd.github.v3+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ref: dispatchRef,
          inputs: dispatchInputs,
        }),
      }
    );

    if (!dispatchResponse.ok) {
      const errorData = await dispatchResponse.text();
      console.error('Failed to trigger GitHub Action:', dispatchResponse.status, errorData);

      let ghMessage = '';
      try {
        const parsedErr = JSON.parse(errorData) as { message?: string };
        ghMessage = typeof parsedErr?.message === 'string' ? parsedErr.message.slice(0, 180) : '';
      } catch {
        ghMessage = '';
      }

      let actionableError =
        'Failed to trigger the A/B workflow. Verify GITHUB_ACTION_TRIGGER_TOKEN and workflow configuration.';
      if (dispatchResponse.status === 401) {
        actionableError =
          'GitHub rejected dispatch (401 Bad Credentials). GITHUB_ACTION_TRIGGER_TOKEN (or session token for private repos) is invalid or expired.';
      } else if (dispatchResponse.status === 403) {
        actionableError = `GitHub denied workflow dispatch (403 Forbidden${ghMessage ? `: ${ghMessage}` : ''}). Ensure the token has Actions Read/Write (or classic workflow) permission.`;
      } else if (dispatchResponse.status === 404) {
        actionableError = `Workflow not found on ${dispatchTargetRepo}@${dispatchRef} (404). Ensure .github/workflows/ab-test.yml exists on that branch and token can access the repo.`;
      } else if (dispatchResponse.status === 422) {
        actionableError = `GitHub rejected workflow inputs (422${ghMessage ? `: ${ghMessage}` : ''}). Sync .github/workflows/ab-test.yml on ${dispatchTargetRepo}.`;
      }

      if (hasRuntimeEnv) {
        await purgeEphemeralRuntimeEnv(runId);
      }

      await ABTestLogs.updateOne(
        { ownerEmail: session.user.email, repoKey, 'abTests.runId': runId },
        {
          $set: {
            'abTests.$.status': 'failed',
            'abTests.$.failureReason': actionableError.slice(0, 300),
          },
        }
      ).catch(() => {});

      return NextResponse.json(
        {
          success: false,
          error: actionableError,
        },
        { status: dispatchResponse.status, headers: rlHeaders }
      );
    }

    return NextResponse.json(
      {
        success: true,
        runId,
        message: 'Sandboxed A/B Performance Test pipeline started',
      },
      { status: 200, headers: rlHeaders }
    );
  } catch (error) {
    console.error('[AB TEST TRIGGER ERROR]:', error);
    return NextResponse.json(
      { success: false, error: 'A/B Test Trigger Failure' },
      { status: 500 }
    );
  }
}
