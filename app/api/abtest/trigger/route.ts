import { randomUUID } from 'node:crypto';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/db_connect';
import ABTestLogs from '@/lib/models/ABTestLogs';
import { ensureABTestIndexes } from '@/lib/abtest/indexes';
import { purgeEphemeralRuntimeEnv, storeEphemeralRuntimeEnv } from '@/lib/abtest/runtimeEnv';
import { parseGitHubRepoUrl, triggerABTestSchema } from '@/lib/validation/schemas';
import { rateLimit, rateLimiters } from '@/lib/rateLimiter';
import { getGitHubAccessToken, parseJsonBody } from '@/lib/auth/session';

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const accessToken = await getGitHubAccessToken(req);

    if (!session || !session.user?.email || !accessToken) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimitResult = await rateLimit(req, {
      ...rateLimiters.auth,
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

    const githubToken = process.env.GITHUB_ACTION_TRIGGER_TOKEN;
    if (!githubToken) {
      console.error('GITHUB_ACTION_TRIGGER_TOKEN not configured');
      return NextResponse.json(
        { success: false, error: 'Server configuration error: Missing GitHub trigger token' },
        { status: 500, headers: rlHeaders }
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

    let dispatchTargetRepo = 'ojaswi1234/drift_seek';
    let dispatchRef = 'main';
    let dispatchAuthToken = githubToken;

    // Never expose user OAuth tokens or private repo code on the shared public central runner.
    if (repoInfo.private) {
      const selfWorkflowRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/workflows/ab-test.yml`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/vnd.github.v3+json',
          },
        }
      );

      if (!selfWorkflowRes.ok) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Private repositories cannot run on DriftSeek’s shared public runner to prevent source/credential exposure. Make the repo public or install .github/workflows/ab-test.yml in your repository.',
          },
          { status: 403, headers: rlHeaders }
        );
      }

      dispatchTargetRepo = `${owner}/${repo}`;
      dispatchRef = repoInfo.default_branch || branches[0];
      dispatchAuthToken = accessToken;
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
      if (repoInfo.private) {
        return NextResponse.json(
          {
            success: false,
            error:
              'For private repositories running in your own GitHub Actions, configure secrets directly in your repository settings instead of DriftSeek ephemeral env vault.',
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
      platform: resolvedPlatform,
      test_path: resolvedTestPath,
      has_runtime_env: hasRuntimeEnv ? 'true' : 'false',
      ...(port ? { app_port: String(port) } : {}),
      ...(buildCommand?.trim() ? { build_command: buildCommand.trim() } : {}),
      ...(startCommand?.trim() ? { start_command: startCommand.trim() } : {}),
    };

    const dispatchResponse = await fetch(
      `https://api.github.com/repos/${dispatchTargetRepo}/actions/workflows/ab-test.yml/dispatches`,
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
      console.error('Failed to trigger GitHub Action:', errorData);

      if (hasRuntimeEnv) {
        await purgeEphemeralRuntimeEnv(runId);
      }

      await ABTestLogs.updateOne(
        { ownerEmail: session.user.email, repoKey, 'abTests.runId': runId },
        {
          $set: {
            'abTests.$.status': 'failed',
            'abTests.$.failureReason': 'Failed to dispatch GitHub Actions workflow.',
          },
        }
      ).catch(() => {});

      return NextResponse.json(
        {
          success: false,
          error:
            'Failed to trigger the A/B workflow. Verify GITHUB_ACTION_TRIGGER_TOKEN and workflow configuration.',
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
