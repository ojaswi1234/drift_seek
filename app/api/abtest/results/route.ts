import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/db_connect';
import ABTestLogs from '@/lib/models/ABTestLogs';
import { ensureABTestIndexes } from '@/lib/abtest/indexes';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { parseJsonBody, safeTimingEqual } from '@/lib/auth/session';
import { abTestResultPayloadSchema, parseGitHubRepoUrl } from '@/lib/validation/schemas';

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const filterUrlParam = searchParams.get('url');
    let filterRepoKey: string | null = null;
    if (filterUrlParam) {
      const parsed = parseGitHubRepoUrl(filterUrlParam);
      if (!parsed) {
        return NextResponse.json(
          { success: false, error: 'Invalid repository URL filter' },
          { status: 400 }
        );
      }
      filterRepoKey = parsed.repoKey;
    }

    await dbConnect();
    await ensureABTestIndexes();

    // Strictly tenant-scoped: users can ONLY view A/B test runs belonging to their own account
    const query: Record<string, unknown> = { ownerEmail: session.user.email };
    if (filterRepoKey) {
      query.repoKey = filterRepoKey;
    }

    const logs = await ABTestLogs.find(query, { abTests: { $slice: -20 } }).lean();

    const sortedLogs = logs
      .map((doc) => ({
        ...doc,
        abTests: Array.isArray(doc.abTests)
          ? [...doc.abTests].sort(
              (a, b) =>
                new Date(b.testedAt || 0).getTime() - new Date(a.testedAt || 0).getTime()
            )
          : [],
      }))
      .sort((a, b) => {
        const latestA = a.abTests[0]?.testedAt ? new Date(a.abTests[0].testedAt).getTime() : 0;
        const latestB = b.abTests[0]?.testedAt ? new Date(b.abTests[0].testedAt).getTime() : 0;
        return latestB - latestA;
      });

    return NextResponse.json({ success: true, data: sortedLogs });
  } catch (error) {
    console.error('GET /api/abtest/results error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch A/B test results' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const expectedToken = (process.env.SEEK_API_TOKEN || '').trim();
    if (!expectedToken) {
      console.error('SEEK_API_TOKEN is not configured');
      return NextResponse.json(
        { success: false, error: 'Server configuration error' },
        { status: 500 }
      );
    }

    const incomingToken = (req.headers.get('x-seek-api-token') || '').trim();
    if (!incomingToken || !safeTimingEqual(incomingToken, expectedToken)) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const parsedBody = await parseJsonBody(req);
    if (!parsedBody.ok) {
      return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
    }

    const validation = abTestResultPayloadSchema.safeParse(parsedBody.data);
    if (!validation.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: validation.error.issues },
        { status: 400 }
      );
    }

    const parsedRepo = parseGitHubRepoUrl(validation.data.githubUrl);
    if (!parsedRepo) {
      return NextResponse.json({ success: false, error: 'Invalid GitHub URL' }, { status: 400 });
    }

    const { runId, testData } = validation.data;
    const testEntry = {
      ...testData,
      runId: runId || undefined,
      status: testData.status || 'completed',
      testedAt: testData.testedAt ? new Date(testData.testedAt) : new Date(),
    };

    await dbConnect();
    await ensureABTestIndexes();

    // Prefer updating the correlated queued entry under the original triggering tenant
    if (runId) {
      const updated = await ABTestLogs.findOneAndUpdate(
        { repoKey: parsedRepo.repoKey, 'abTests.runId': runId },
        {
          $set: {
            'abTests.$.testedAt': testEntry.testedAt,
            'abTests.$.status': testEntry.status,
            'abTests.$.baselineBranch': testEntry.baselineBranch,
            'abTests.$.candidateBranch': testEntry.candidateBranch,
            'abTests.$.detectedStack': testEntry.detectedStack,
            'abTests.$.platform': testEntry.platform,
            'abTests.$.benchmarkMode': testEntry.benchmarkMode,
            'abTests.$.gateMode': testEntry.gateMode,
            'abTests.$.testPath': testEntry.testPath,
            'abTests.$.failureReason': testEntry.failureReason,
            'abTests.$.workflowRunUrl': testEntry.workflowRunUrl,
            'abTests.$.baselineMetrics': testEntry.baselineMetrics,
            'abTests.$.candidateMetrics': testEntry.candidateMetrics,
            'abTests.$.passed': testEntry.passed,
          },
        },
        { new: true }
      );

      if (updated) {
        return NextResponse.json({ success: true, data: updated }, { status: 200 });
      }
    }

    // Fallback for manual GitHub workflow_dispatch runs without UI-originated runId
    const fallbackOwner = 'workflow-manual';
    const logEntity = await ABTestLogs.findOneAndUpdate(
      { ownerEmail: fallbackOwner, repoKey: parsedRepo.repoKey },
      {
        $setOnInsert: {
          ownerEmail: fallbackOwner,
          repoKey: parsedRepo.repoKey,
          githubUrl: parsedRepo.canonicalUrl,
        },
        $push: {
          abTests: {
            $each: [testEntry],
            $slice: -100,
          },
        },
      },
      { upsert: true, new: true }
    );

    return NextResponse.json({ success: true, data: logEntity }, { status: 201 });
  } catch (error) {
    console.error('POST /api/abtest/results error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to save A/B test results' },
      { status: 500 }
    );
  }
}
