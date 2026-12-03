export type ABPlatformOption =
  | 'auto'
  | 'web-backend'
  | 'web-frontend'
  | 'mobile'
  | 'desktop'
  | 'library';

export type ConcreteABPlatform = Exclude<ABPlatformOption, 'auto'>;

export interface RepoPlatformTarget {
  platform: ConcreteABPlatform;
  label: string;
  recommended: boolean;
  reason: string;
  folder: string;
}

export interface RepoInspectResult {
  recommendedPlatform: ConcreteABPlatform | 'auto';
  summary: string;
  detectedFolders: string[];
  targets: RepoPlatformTarget[];
}

type JsonMap = Record<string, unknown>;

const PLATFORM_LABELS: Record<ConcreteABPlatform, string> = {
  'web-backend': 'Web Backend / API',
  'web-frontend': 'Website / Frontend',
  mobile: 'Mobile App',
  desktop: 'Desktop App',
  library: 'Library / CLI',
};

function getDeps(pkg: JsonMap | null | undefined): Record<string, string> {
  if (!pkg || typeof pkg !== 'object') return {};
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? (pkg.dependencies as Record<string, string>) : {};
  const devDeps =
    pkg.devDependencies && typeof pkg.devDependencies === 'object'
      ? (pkg.devDependencies as Record<string, string>)
      : {};
  return { ...deps, ...devDeps };
}

/**
 * Inspects repository file paths and manifests to identify multi-platform / cross-native targets
 * (e.g., Flutter android/web/linux folders, MERN server/client monorepos, Electron/Tauri apps).
 */
export function analyzeRepoTree(
  rawPaths: string[],
  rootPackageJson?: JsonMap | null,
  pubspecContent?: string | null,
  subPackageJsons?: Record<string, JsonMap | null>
): RepoInspectResult {
  const paths = rawPaths.map((p) => p.replace(/^\/+/, ''));
  const lowerSet = new Set(paths.map((p) => p.toLowerCase()));
  const hasExact = (p: string) => lowerSet.has(p.toLowerCase());
  const hasPrefix = (dir: string) => {
    const norm = `${dir.toLowerCase().replace(/\/+$/, '')}/`;
    return paths.some((p) => p.toLowerCase().startsWith(norm));
  };

  const detectedFolders: string[] = [];
  for (const dir of [
    'android',
    'ios',
    'web',
    'linux',
    'windows',
    'macos',
    'src-tauri',
    'electron',
    'server',
    'backend',
    'api',
    'client',
    'frontend',
    'mobile',
    'apps/web',
    'apps/mobile',
  ]) {
    if (hasPrefix(dir)) detectedFolders.push(`${dir}/`);
  }

  const rootDeps = getDeps(rootPackageJson);
  const targetsByPlatform = new Map<ConcreteABPlatform, Omit<RepoPlatformTarget, 'recommended'>>();

  const addTarget = (platform: ConcreteABPlatform, reason: string, folder: string) => {
    if (!targetsByPlatform.has(platform)) {
      targetsByPlatform.set(platform, {
        platform,
        label: PLATFORM_LABELS[platform],
        reason,
        folder,
      });
    }
  };

  // 1. Cross-Native Flutter (inspect android/, web/, linux/, ios/ folders)
  const isFlutter =
    hasExact('pubspec.yaml') &&
    (!pubspecContent || /\b(flutter:|sdk:\s*flutter)\b/i.test(pubspecContent));

  if (isFlutter) {
    if (hasPrefix('android') || hasPrefix('ios') || hasPrefix('mobile')) {
      addTarget(
        'mobile',
        hasPrefix('android') ? 'Flutter project with android/ target folder' : 'Flutter mobile project',
        hasPrefix('android') ? 'android/' : '.'
      );
    }
    if (hasPrefix('web')) {
      addTarget('web-frontend', 'Flutter web/ target folder (build web + Chromium Vitals)', 'web/');
    }
    if (hasPrefix('linux')) {
      addTarget('desktop', 'Flutter desktop linux/ target folder', 'linux/');
    }
    if (targetsByPlatform.size === 0) {
      addTarget('mobile', 'Flutter pubspec.yaml project', '.');
    }
  }

  // 2. Native Android Gradle
  if (
    hasExact('app/src/main/AndroidManifest.xml') ||
    hasExact('AndroidManifest.xml') ||
    (hasPrefix('android') && (hasExact('android/build.gradle') || hasExact('android/build.gradle.kts')))
  ) {
    addTarget(
      'mobile',
      'Native Android Gradle project',
      hasPrefix('android') ? 'android/' : 'app/'
    );
  }

  // 3. Cross-Native React Native / Expo
  if (rootDeps['react-native'] || rootDeps.expo) {
    addTarget(
      'mobile',
      rootDeps.expo ? 'Expo cross-platform mobile project' : 'React Native mobile project',
      hasPrefix('android') ? 'android/' : '.'
    );
    if (rootDeps['react-native-web'] || hasPrefix('web')) {
      addTarget('web-frontend', 'Web support detected alongside React Native', hasPrefix('web') ? 'web/' : '.');
    }
  }

  // 4. Desktop Electron & Tauri
  if (rootDeps.electron || hasPrefix('electron')) {
    addTarget(
      'desktop',
      'Electron desktop application',
      hasPrefix('electron') ? 'electron/' : '.'
    );
    if (rootDeps.vite || rootDeps.next || rootDeps['react-scripts']) {
      addTarget('web-frontend', 'Renderer frontend bundler detected inside Electron repo', '.');
    }
  }

  if (
    hasExact('src-tauri/Cargo.toml') ||
    Boolean(rootDeps['@tauri-apps/api'] || rootDeps['@tauri-apps/cli'])
  ) {
    addTarget('desktop', 'Tauri Rust desktop application', 'src-tauri/');
    addTarget('web-frontend', 'Frontend UI bundled with Tauri', hasPrefix('src') ? 'src/' : '.');
  }

  // 5. Monorepo folders (server/client/mobile/apps/*)
  const backendFolder = ['server', 'backend', 'api', 'services/api', 'packages/api'].find((f) =>
    hasPrefix(f)
  );
  const frontendFolder = ['client', 'frontend', 'web', 'apps/web', 'packages/web'].find(
    (f) => hasPrefix(f) && !isFlutter
  );
  const mobileFolder = ['mobile', 'apps/mobile', 'packages/mobile'].find(
    (f) => hasPrefix(f) && !isFlutter
  );

  if (mobileFolder) {
    const mobilePkg = subPackageJsons?.[mobileFolder];
    const mDeps = getDeps(mobilePkg);
    addTarget(
      'mobile',
      mDeps.expo || mDeps['react-native']
        ? `Mobile workspace in ${mobileFolder}/`
        : `Mobile folder detected (${mobileFolder}/)`,
      `${mobileFolder}/`
    );
  }

  if (frontendFolder) {
    addTarget('web-frontend', `Web frontend workspace in ${frontendFolder}/`, `${frontendFolder}/`);
  }

  if (backendFolder) {
    addTarget('web-backend', `Backend service folder in ${backendFolder}/`, `${backendFolder}/`);
  }

  // 6. Root web manifests
  if (rootDeps.next || ((rootDeps.vite || rootDeps['react-scripts']) && !rootDeps.electron && !rootDeps['@tauri-apps/api'])) {
    addTarget(
      'web-frontend',
      rootDeps.next ? 'Next.js web application' : 'SPA frontend bundler (Vite / React)',
      '.'
    );
  }

  const hasNodeServerFw = Boolean(
    rootDeps.express ||
      rootDeps.fastify ||
      rootDeps['@nestjs/core'] ||
      rootDeps.koa ||
      rootDeps.hono ||
      rootDeps['@hapi/hapi'] ||
      (rootPackageJson && typeof rootPackageJson.scripts === 'object' && rootPackageJson.scripts && 'start' in rootPackageJson.scripts && !rootDeps.electron && !rootDeps.expo && !rootDeps['react-native'])
  );

  const hasBackendLangFiles =
    hasExact('Dockerfile') ||
    hasExact('requirements.txt') ||
    hasExact('pyproject.toml') ||
    hasExact('go.mod') ||
    hasExact('pom.xml') ||
    (hasExact('Cargo.toml') && !hasExact('src-tauri/Cargo.toml')) ||
    hasNodeServerFw;

  if (hasBackendLangFiles) {
    addTarget('web-backend', 'HTTP server / API or containerizable backend detected', '.');
  }

  if (hasExact('Cargo.toml') || hasExact('go.mod') || hasExact('pyproject.toml') || Boolean(rootPackageJson)) {
    addTarget('library', 'Build, bundle size & microbenchmark evaluation', '.');
  }

  // Pick single best recommendation based on repo type priority
  let recommendedPlatform: ConcreteABPlatform | 'auto' = 'auto';
  if (targetsByPlatform.has('mobile') && (isFlutter || Boolean(rootDeps['react-native'] || rootDeps.expo) || hasExact('app/src/main/AndroidManifest.xml') || hasPrefix('android'))) {
    recommendedPlatform = 'mobile';
  } else if (targetsByPlatform.has('desktop')) {
    recommendedPlatform = 'desktop';
  } else if (backendFolder && targetsByPlatform.has('web-backend')) {
    recommendedPlatform = 'web-backend';
  } else if (targetsByPlatform.has('web-frontend') && (rootDeps.next || rootDeps.vite || rootDeps['react-scripts'] || Boolean(frontendFolder))) {
    recommendedPlatform = 'web-frontend';
  } else if (targetsByPlatform.has('web-backend')) {
    recommendedPlatform = 'web-backend';
  } else if (targetsByPlatform.has('web-frontend')) {
    recommendedPlatform = 'web-frontend';
  } else if (targetsByPlatform.has('mobile')) {
    recommendedPlatform = 'mobile';
  } else if (targetsByPlatform.has('library')) {
    recommendedPlatform = 'library';
  }

  const targets: RepoPlatformTarget[] = Array.from(targetsByPlatform.values()).map((t) => ({
    ...t,
    recommended: t.platform === recommendedPlatform,
  }));

  const iosOrDesktopHostNote =
    (hasPrefix('ios') || hasPrefix('macos') || hasPrefix('windows')) &&
    recommendedPlatform !== 'web-backend'
      ? ' Note: Linux sandbox runs Android/Web/Linux targets.'
      : '';

  const recObj = targets.find((t) => t.recommended);
  const folderHint = detectedFolders.length > 0 ? `Folders: ${detectedFolders.slice(0, 5).join(', ')}. ` : '';
  const summary = recObj
    ? `${folderHint}Recommended: ${recObj.label} (${recObj.reason}).${iosOrDesktopHostNote}`
    : `No explicit framework folder matched — Auto-detect will inspect at runtime.${iosOrDesktopHostNote}`;

  return {
    recommendedPlatform,
    summary,
    detectedFolders,
    targets,
  };
}
