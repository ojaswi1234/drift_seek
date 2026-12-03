/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ABResultData } from "@/components/modals/results/ABResultStatsModal";

export function flattenABLogs(logs: any[]): ABResultData[] {
  if (!Array.isArray(logs)) return [];
  const flattened: ABResultData[] = [];
  for (const doc of logs) {
    if (!doc?.githubUrl || !Array.isArray(doc.abTests)) continue;
    for (const run of doc.abTests) {
      flattened.push({
        githubUrl: doc.githubUrl,
        testedAt: run.testedAt || new Date().toISOString(),
        metrics: {
          runId: run.runId,
          status: run.status,
          baselineBranch: run.baselineBranch,
          candidateBranch: run.candidateBranch,
          detectedStack: run.detectedStack,
          platform: run.platform,
          benchmarkMode: run.benchmarkMode,
          gateMode: run.gateMode,
          testPath: run.testPath,
          failureReason: run.failureReason,
          workflowRunUrl: run.workflowRunUrl,
          baselineMetrics: run.baselineMetrics,
          candidateMetrics: run.candidateMetrics,
          passed: run.passed,
        },
      });
    }
  }
  return flattened.sort(
    (a, b) => new Date(b.testedAt).getTime() - new Date(a.testedAt).getTime()
  );
}
