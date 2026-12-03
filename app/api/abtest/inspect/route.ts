import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { getGitHubAccessToken } from '@/lib/auth/session';
import { rateLimit } from '@/lib/rateLimiter';
import { analyzeRepoTree } from '@/lib/abtest/repoInspector';
import { CALLER_WORKFLOW_PATH } from '@/lib/abtest/callerWorkflowTemplate';
import { getUserCentralAccess } from '@/lib/abtest/centralAccess';

const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9_.-]+$/;
const SAFE_BRANCH_REGEX = /^(?!-)(?!.*\.\.)[a-zA-Z0-9_.-]+(\/[a-zA-Z0-9_.-]+)*$/;

async function fetchGitHubFileJsonOrText(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  accessToken: string
): Promise<string | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}?ref=${encodeURIComponent(branch)}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github.v3+json',
        },
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: string; encoding?: string };
    if (data?.content && data.encoding === 'base64') {
      return Buffer.from(data.content, 'base64').toString('utf8');
    }
    return null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const accessToken = await getGitHubAccessToken(req);

    if (!session || !session.user?.email || !accessToken) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const rateLimitResult = await rateLimit(req, {
      windowMs: 60_000,
      maxRequests: 40,
      keyPrefix: 'rl:ab:inspect',
      identifier: session.user.email,
    });
    if (!rateLimitResult.success) {
      return NextResponse.json(
        { success: false, error: 'Too Many Requests' },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(req.url);
    const owner = searchParams.get('owner')?.trim() || '';
    const repo = searchParams.get('repo')?.trim() || '';
    const branch = searchParams.get('branch')?.trim() || 'main';

    if (
      !SAFE_SEGMENT_REGEX.test(owner) ||
      !SAFE_SEGMENT_REGEX.test(repo) ||
      owner === '.' ||
      owner === '..' ||
      repo === '.' ||
      repo === '..' ||
      !SAFE_BRANCH_REGEX.test(branch)
    ) {
      return NextResponse.json({ success: false, error: 'Invalid repository or branch parameter' }, { status: 400 });
    }

    const ghHeaders = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github.v3+json',
    };

    // Inspect directory/file tree up to 2-3 levels efficiently via Git Trees API
    let paths: string[] = [];
    const treeRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { headers: ghHeaders, cache: 'no-store' }
    );

    if (treeRes.ok) {
      const treeJson = (await treeRes.json()) as { tree?: Array<{ path?: string }> };
      if (Array.isArray(treeJson?.tree)) {
        paths = treeJson.tree
          .map((item) => item?.path || '')
          .filter((p) => p.length > 0 && p.split('/').length <= 4)
          .slice(0, 1500);
      }
    } else {
      const rootRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents?ref=${encodeURIComponent(branch)}`,
        { headers: ghHeaders, cache: 'no-store' }
      );
      if (rootRes.ok) {
        const rootJson = (await rootRes.json()) as Array<{ name?: string; type?: string }>;
        if (Array.isArray(rootJson)) {
          paths = rootJson.map((e) => (e.type === 'dir' ? `${e.name}/` : e.name || '')).filter(Boolean);
        }
      }
    }

    const hasRootPkg = paths.includes('package.json');
    const hasPubspec = paths.includes('pubspec.yaml');
    const mobilePkgDir = ['mobile', 'apps/mobile', 'packages/mobile'].find((d) =>
      paths.includes(`${d}/package.json`)
    );

    const hasCallerWorkflow =
      paths.includes(CALLER_WORKFLOW_PATH) || paths.includes('.github/workflows/ab-test.yml');

    const [pkgRaw, pubspecRaw, mobilePkgRaw, centralAccess] = await Promise.all([
      hasRootPkg ? fetchGitHubFileJsonOrText(owner, repo, branch, 'package.json', accessToken) : Promise.resolve(null),
      hasPubspec ? fetchGitHubFileJsonOrText(owner, repo, branch, 'pubspec.yaml', accessToken) : Promise.resolve(null),
      mobilePkgDir
        ? fetchGitHubFileJsonOrText(owner, repo, branch, `${mobilePkgDir}/package.json`, accessToken)
        : Promise.resolve(null),
      getUserCentralAccess(session.user.email, session.user.username),
    ]);

    let rootPkg: Record<string, unknown> | null = null;
    if (pkgRaw) {
      try {
        rootPkg = JSON.parse(pkgRaw) as Record<string, unknown>;
      } catch {
        rootPkg = null;
      }
    }

    const subPkgs: Record<string, Record<string, unknown> | null> = {};
    if (mobilePkgDir && mobilePkgRaw) {
      try {
        subPkgs[mobilePkgDir] = JSON.parse(mobilePkgRaw) as Record<string, unknown>;
      } catch {
        subPkgs[mobilePkgDir] = null;
      }
    }

    const inspection = analyzeRepoTree(paths, rootPkg, pubspecRaw, subPkgs);
    return NextResponse.json({
      success: true,
      ...inspection,
      workflowInstalled: hasCallerWorkflow,
      hasCentralAccess: centralAccess.hasActiveGrant,
      isAdmin: centralAccess.isAdmin,
    });
  } catch (err) {
    console.error('GET /api/abtest/inspect error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to inspect repository structure' },
      { status: 500 }
    );
  }
}
