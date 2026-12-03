import ABTestLogs from '@/lib/models/ABTestLogs';

let indexPromise: Promise<void> | null = null;

/**
 * Ensures legacy single-field unique index `githubUrl_1` is dropped and replaced
 * by compound per-owner index `{ ownerEmail: 1, repoKey: 1 }`.
 */
export async function ensureABTestIndexes(): Promise<void> {
  if (!indexPromise) {
    indexPromise = (async () => {
      try {
        const indexes = await ABTestLogs.collection.indexes().catch(() => []);
        const legacyIdx = indexes.find(
          (idx) =>
            idx.name === 'githubUrl_1' ||
            (idx.unique && idx.key && Object.keys(idx.key).length === 1 && idx.key.githubUrl === 1)
        );
        if (legacyIdx?.name) {
          await ABTestLogs.collection.dropIndex(legacyIdx.name).catch(() => {});
        }
        await ABTestLogs.syncIndexes().catch(() => {});
      } catch (err) {
        console.warn('ensureABTestIndexes warning:', err);
      }
    })();
  }
  await indexPromise;
}
