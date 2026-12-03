"use client";

import React, { useEffect, useMemo } from "react";
import { X, GitBranch, CheckCircle2, AlertTriangle, ExternalLink } from "lucide-react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  RadialLinearScale,
  Filler,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar, Radar } from "react-chartjs-2";

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  RadialLinearScale,
  Filler,
  Tooltip,
  Legend
);

type MetricSet = {
  requestsPerSecond?: number;
  latencyAverage?: number;
  latency50th?: number;
  latency95th?: number;
  latency99th?: number;
  successRate?: number;
  errors?: number;
  timeouts?: number;
  non2xx?: number;
  throughputBytesPerSec?: number;
  avgBytesPerReq?: number;
  peakMemoryMb?: number;
  avgCpuPercent?: number;
  buildTimeMs?: number;
  bootTimeMs?: number;
  bundleSizeKb?: number;
  tailRatio?: number;
  lcpMs?: number;
  fcpMs?: number;
  cls?: number;
  tbtMs?: number;
  jsHeapMb?: number;
  artifactSizeKb?: number;
};

type TestMetrics = {
  runId?: string;
  status?: "queued" | "running" | "completed" | "failed";
  baselineBranch?: string;
  candidateBranch?: string;
  detectedStack?: string;
  platform?: string;
  benchmarkMode?: "http" | "browser" | "artifact" | "desktop";
  gateMode?: "regression-guard" | "strict-speedup";
  testPath?: string;
  failureReason?: string;
  workflowRunUrl?: string;
  baselineMetrics?: MetricSet;
  candidateMetrics?: MetricSet;
  passed?: boolean;
};

export type ABResultData = {
  githubUrl: string;
  testedAt: string;
  metrics: TestMetrics;
};

interface ABResultStatsModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: ABResultData | null;
}

const toFixedSafe = (value: number, decimals = 2) => {
  if (!Number.isFinite(value)) return "0";
  return value.toFixed(decimals);
};

const percentDelta = (base: number, next: number) => {
  if (!Number.isFinite(base) || !Number.isFinite(next)) return 0;
  if (base === 0) return next === 0 ? 0 : 100;
  return ((next - base) / base) * 100;
};

export default function ABResultStatsModal({ isOpen, onClose, data }: ABResultStatsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, onClose]);

  const normalized = useMemo(() => {
    if (!data) {
      return {
        repoName: "",
        testedAt: "",
        status: "completed" as const,
        baselineBranch: "baseline",
        candidateBranch: "candidate",
        detectedStack: "",
        platform: "",
        benchmarkMode: "http" as const,
        gateMode: "regression-guard",
        testPath: "/",
        failureReason: "",
        workflowRunUrl: "",
        baseline: {
          requestsPerSecond: 0,
          latencyAverage: 0,
          latency50th: 0,
          latency95th: 0,
          latency99th: 0,
          successRate: 0,
          non2xx: 0,
          avgBytesPerReq: 0,
          peakMemoryMb: 0,
          avgCpuPercent: 0,
          buildTimeMs: 0,
          bootTimeMs: 0,
          bundleSizeKb: 0,
          tailRatio: 0,
          lcpMs: 0,
          fcpMs: 0,
          cls: 0,
          tbtMs: 0,
          jsHeapMb: 0,
          artifactSizeKb: 0,
        },
        candidate: {
          requestsPerSecond: 0,
          latencyAverage: 0,
          latency50th: 0,
          latency95th: 0,
          latency99th: 0,
          successRate: 0,
          non2xx: 0,
          avgBytesPerReq: 0,
          peakMemoryMb: 0,
          avgCpuPercent: 0,
          buildTimeMs: 0,
          bootTimeMs: 0,
          bundleSizeKb: 0,
          tailRatio: 0,
          lcpMs: 0,
          fcpMs: 0,
          cls: 0,
          tbtMs: 0,
          jsHeapMb: 0,
          artifactSizeKb: 0,
        },
        passed: false,
      };
    }

    const metrics = data.metrics || {};
    const baseline = {
      requestsPerSecond: Number(metrics.baselineMetrics?.requestsPerSecond || 0),
      latencyAverage: Number(metrics.baselineMetrics?.latencyAverage || 0),
      latency50th: Number(metrics.baselineMetrics?.latency50th || 0),
      latency95th: Number(metrics.baselineMetrics?.latency95th || 0),
      latency99th: Number(metrics.baselineMetrics?.latency99th || 0),
      successRate: Number(metrics.baselineMetrics?.successRate || 0),
      non2xx: Number(metrics.baselineMetrics?.non2xx || 0),
      avgBytesPerReq: Number(metrics.baselineMetrics?.avgBytesPerReq || 0),
      peakMemoryMb: Number(metrics.baselineMetrics?.peakMemoryMb || 0),
      avgCpuPercent: Number(metrics.baselineMetrics?.avgCpuPercent || 0),
      buildTimeMs: Number(metrics.baselineMetrics?.buildTimeMs || 0),
      bootTimeMs: Number(metrics.baselineMetrics?.bootTimeMs || 0),
      bundleSizeKb: Number(metrics.baselineMetrics?.bundleSizeKb || 0),
      tailRatio: Number(metrics.baselineMetrics?.tailRatio || 0),
      lcpMs: Number(metrics.baselineMetrics?.lcpMs || 0),
      fcpMs: Number(metrics.baselineMetrics?.fcpMs || 0),
      cls: Number(metrics.baselineMetrics?.cls || 0),
      tbtMs: Number(metrics.baselineMetrics?.tbtMs || 0),
      jsHeapMb: Number(metrics.baselineMetrics?.jsHeapMb || 0),
      artifactSizeKb: Number(metrics.baselineMetrics?.artifactSizeKb || 0),
    };

    const candidate = {
      requestsPerSecond: Number(metrics.candidateMetrics?.requestsPerSecond || 0),
      latencyAverage: Number(metrics.candidateMetrics?.latencyAverage || 0),
      latency50th: Number(metrics.candidateMetrics?.latency50th || 0),
      latency95th: Number(metrics.candidateMetrics?.latency95th || 0),
      latency99th: Number(metrics.candidateMetrics?.latency99th || 0),
      successRate: Number(metrics.candidateMetrics?.successRate || 0),
      non2xx: Number(metrics.candidateMetrics?.non2xx || 0),
      avgBytesPerReq: Number(metrics.candidateMetrics?.avgBytesPerReq || 0),
      peakMemoryMb: Number(metrics.candidateMetrics?.peakMemoryMb || 0),
      avgCpuPercent: Number(metrics.candidateMetrics?.avgCpuPercent || 0),
      buildTimeMs: Number(metrics.candidateMetrics?.buildTimeMs || 0),
      bootTimeMs: Number(metrics.candidateMetrics?.bootTimeMs || 0),
      bundleSizeKb: Number(metrics.candidateMetrics?.bundleSizeKb || 0),
      tailRatio: Number(metrics.candidateMetrics?.tailRatio || 0),
      lcpMs: Number(metrics.candidateMetrics?.lcpMs || 0),
      fcpMs: Number(metrics.candidateMetrics?.fcpMs || 0),
      cls: Number(metrics.candidateMetrics?.cls || 0),
      tbtMs: Number(metrics.candidateMetrics?.tbtMs || 0),
      jsHeapMb: Number(metrics.candidateMetrics?.jsHeapMb || 0),
      artifactSizeKb: Number(metrics.candidateMetrics?.artifactSizeKb || 0),
    };

    const parsedDate = data.testedAt ? new Date(data.testedAt) : null;
    const testedAtStr =
      parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toLocaleString() : "N/A";

    const status = metrics.status || "completed";
    const passed = status !== "failed" && status !== "queued" && metrics.passed === true;

    return {
      repoName: (data.githubUrl || "").replace("https://github.com/", ""),
      testedAt: testedAtStr,
      status,
      baselineBranch: metrics.baselineBranch || "baseline",
      candidateBranch: metrics.candidateBranch || "candidate",
      detectedStack: metrics.detectedStack || "",
      platform: metrics.platform || "",
      benchmarkMode: metrics.benchmarkMode || "http",
      gateMode: metrics.gateMode || "regression-guard",
      testPath: metrics.testPath || "/",
      failureReason: metrics.failureReason || "",
      workflowRunUrl: metrics.workflowRunUrl || "",
      baseline,
      candidate,
      passed,
    };
  }, [data]);

  // Same-unit chart (all ms) so P50/P95/P99 latency bars are never flattened by RPS values
  const latencyBarData = {
    labels: ["Avg Latency", "P50 Latency", "P95 Latency", "P99 Latency"],
    datasets: [
      {
        label: normalized.baselineBranch,
        data: [
          normalized.baseline.latencyAverage,
          normalized.baseline.latency50th,
          normalized.baseline.latency95th,
          normalized.baseline.latency99th,
        ],
        backgroundColor: "rgba(2, 132, 199, 0.75)",
        borderRadius: 8,
      },
      {
        label: normalized.candidateBranch,
        data: [
          normalized.candidate.latencyAverage,
          normalized.candidate.latency50th,
          normalized.candidate.latency95th,
          normalized.candidate.latency99th,
        ],
        backgroundColor: "rgba(22, 163, 74, 0.75)",
        borderRadius: 8,
      },
    ],
  };

  const maxRps = Math.max(normalized.baseline.requestsPerSecond, normalized.candidate.requestsPerSecond, 1);
  const maxAvgLat = Math.max(normalized.baseline.latencyAverage, normalized.candidate.latencyAverage, 1);
  const maxP99Lat = Math.max(normalized.baseline.latency99th, normalized.candidate.latency99th, 1);

  const radarData = {
    labels: ["Throughput (norm)", "Stability (%)", "Avg Speed (norm)", "Tail Speed (norm)"],
    datasets: [
      {
        label: normalized.baselineBranch,
        data: [
          (normalized.baseline.requestsPerSecond / maxRps) * 100,
          normalized.baseline.successRate,
          normalized.baseline.latencyAverage > 0
            ? Math.max(0, 100 - (normalized.baseline.latencyAverage / maxAvgLat) * 50)
            : 100,
          normalized.baseline.latency99th > 0
            ? Math.max(0, 100 - (normalized.baseline.latency99th / maxP99Lat) * 50)
            : 100,
        ],
        borderColor: "rgba(2, 132, 199, 1)",
        backgroundColor: "rgba(2, 132, 199, 0.2)",
      },
      {
        label: normalized.candidateBranch,
        data: [
          (normalized.candidate.requestsPerSecond / maxRps) * 100,
          normalized.candidate.successRate,
          normalized.candidate.latencyAverage > 0
            ? Math.max(0, 100 - (normalized.candidate.latencyAverage / maxAvgLat) * 50)
            : 100,
          normalized.candidate.latency99th > 0
            ? Math.max(0, 100 - (normalized.candidate.latency99th / maxP99Lat) * 50)
            : 100,
        ],
        borderColor: "rgba(22, 163, 74, 1)",
        backgroundColor: "rgba(22, 163, 74, 0.2)",
      },
    ],
  };

  if (!isOpen || !data) return null;

  const rpsDelta = percentDelta(
    normalized.baseline.requestsPerSecond,
    normalized.candidate.requestsPerSecond
  );
  const avgLatencyDelta = percentDelta(
    normalized.baseline.latencyAverage,
    normalized.candidate.latencyAverage
  );
  const p99Delta = percentDelta(normalized.baseline.latency99th, normalized.candidate.latency99th);
  const successDelta = percentDelta(
    normalized.baseline.successRate,
    normalized.candidate.successRate
  );
  const isArtifactMode =
    normalized.benchmarkMode === "artifact" || normalized.benchmarkMode === "desktop";
  const hasWebVitals =
    normalized.baseline.lcpMs > 0 ||
    normalized.candidate.lcpMs > 0 ||
    normalized.baseline.fcpMs > 0 ||
    normalized.candidate.fcpMs > 0;
  const artifactDelta = percentDelta(
    normalized.baseline.artifactSizeKb,
    normalized.candidate.artifactSizeKb
  );
  const buildTimeDelta = percentDelta(
    normalized.baseline.buildTimeMs,
    normalized.candidate.buildTimeMs
  );
  const ramDelta = percentDelta(
    normalized.baseline.peakMemoryMb,
    normalized.candidate.peakMemoryMb
  );
  const bootDelta = percentDelta(normalized.baseline.bootTimeMs, normalized.candidate.bootTimeMs);
  const artifactChartData = {
    labels: ["Build Time (s)", "Artifact Size (MB)", "Peak RAM (MB)", "Bundle Size (KB)"],
    datasets: [
      {
        label: normalized.baselineBranch,
        data: [
          Number((normalized.baseline.buildTimeMs / 1000).toFixed(2)),
          Number((normalized.baseline.artifactSizeKb / 1024).toFixed(2)),
          normalized.baseline.peakMemoryMb,
          normalized.baseline.bundleSizeKb,
        ],
        backgroundColor: "rgba(2, 132, 199, 0.75)",
        borderRadius: 8,
      },
      {
        label: normalized.candidateBranch,
        data: [
          Number((normalized.candidate.buildTimeMs / 1000).toFixed(2)),
          Number((normalized.candidate.artifactSizeKb / 1024).toFixed(2)),
          normalized.candidate.peakMemoryMb,
          normalized.candidate.bundleSizeKb,
        ],
        backgroundColor: "rgba(22, 163, 74, 0.75)",
        borderRadius: 8,
      },
    ],
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-4">
      <div className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ab-stats-modal-title"
        className="relative w-full max-w-7xl max-h-[92dvh] overflow-hidden bg-white text-gray-900 border border-gray-200 rounded-2xl shadow-xl flex flex-col [transform:translateZ(0)]"
      >
        <div className="px-4 sm:px-8 py-4 sm:py-5 border-b border-gray-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="ab-stats-modal-title"
                className="text-lg sm:text-2xl font-orbitron font-bold tracking-wide text-black break-words"
              >
                Results Stats Dashboard
              </h2>
              <span
                className={`sm:hidden inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded ${
                  normalized.status === "queued"
                    ? "bg-amber-100 text-amber-800"
                    : normalized.passed
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-red-100 text-red-700"
                }`}
              >
                {normalized.passed ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                {normalized.status === "queued"
                  ? "Queued in Sandbox"
                  : normalized.passed
                    ? "Gate Passed"
                    : normalized.status === "failed"
                      ? "Run Failed"
                      : "Performance Regression"}
              </span>
            </div>
            <p className="text-xs sm:text-sm font-mono text-gray-500 mt-1.5 truncate">{normalized.repoName}</p>
            <div className="flex flex-wrap items-center gap-2 mt-2.5 text-xs font-mono text-gray-600">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-gray-200 bg-gray-50 max-w-full min-w-0">
                <GitBranch size={12} className="shrink-0" />
                <span className="truncate">{normalized.baselineBranch}</span>
              </span>
              <span>vs</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-gray-200 bg-gray-50 max-w-full min-w-0">
                <GitBranch size={12} className="shrink-0" />
                <span className="truncate">{normalized.candidateBranch}</span>
              </span>
              {normalized.platform && (
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                  {normalized.platform}
                </span>
              )}
              {normalized.detectedStack && (
                <span className="px-2 py-0.5 rounded bg-zinc-900 text-white">
                  {normalized.detectedStack}
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                {normalized.gateMode}
              </span>
              <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 max-w-full truncate">
                {normalized.testPath}
              </span>
              <span className="text-gray-400">{normalized.testedAt}</span>
              {normalized.workflowRunUrl && (
                <a
                  href={normalized.workflowRunUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  Action Logs <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded ${
                normalized.status === "queued"
                  ? "bg-amber-100 text-amber-800"
                  : normalized.passed
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-red-100 text-red-700"
              }`}
            >
              {normalized.passed ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
              {normalized.status === "queued"
                ? "Queued in Sandbox"
                : normalized.passed
                  ? "Gate Passed"
                  : normalized.status === "failed"
                    ? "Run Failed"
                    : "Performance Regression"}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-2 min-w-10 min-h-10 flex items-center justify-center text-gray-400 hover:text-black hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
              aria-label="Close stats modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto overscroll-contain will-change-scroll p-4 sm:p-8 space-y-6 sm:space-y-8 scrollbtn">
          {normalized.failureReason && (
            <div className="p-3.5 sm:p-4 rounded-xl bg-red-50 border border-red-200 text-xs font-mono text-red-800 break-words">
              <strong>Gate / Sandbox Note:</strong> {normalized.failureReason}
            </div>
          )}

          {isArtifactMode ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <DeltaStatCard
                label="Artifact Size Delta"
                value={`${toFixedSafe(artifactDelta)}%`}
                positive={artifactDelta <= 10}
              />
              <DeltaStatCard
                label="Build Time Delta"
                value={`${toFixedSafe(buildTimeDelta)}%`}
                positive={buildTimeDelta <= 15}
              />
              <DeltaStatCard
                label="Peak RAM Delta"
                value={`${toFixedSafe(ramDelta)}%`}
                positive={ramDelta <= 15}
              />
              <DeltaStatCard
                label="Cold Launch / Run"
                value={
                  normalized.candidate.bootTimeMs > 0
                    ? `${Math.round(normalized.candidate.bootTimeMs)} ms`
                    : `${toFixedSafe(bootDelta)}%`
                }
                positive={bootDelta <= 15}
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <DeltaStatCard label="RPS Delta" value={`${toFixedSafe(rpsDelta)}%`} positive={rpsDelta >= 0} />
                <DeltaStatCard
                  label="Avg Latency Delta"
                  value={`${toFixedSafe(avgLatencyDelta)}%`}
                  positive={avgLatencyDelta <= 0}
                />
                <DeltaStatCard
                  label="P99 Latency Delta"
                  value={`${toFixedSafe(p99Delta)}%`}
                  positive={p99Delta <= 0}
                />
                <DeltaStatCard
                  label="Success Rate Delta"
                  value={`${toFixedSafe(successDelta)}%`}
                  positive={successDelta >= 0}
                />
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <DeltaStatCard
                  label="Peak RAM"
                  value={
                    normalized.candidate.peakMemoryMb > 0
                      ? `${toFixedSafe(normalized.candidate.peakMemoryMb)} MB`
                      : "N/A"
                  }
                  positive={
                    normalized.baseline.peakMemoryMb <= 0 ||
                    normalized.candidate.peakMemoryMb <= normalized.baseline.peakMemoryMb * 1.15
                  }
                />
                <DeltaStatCard
                  label="Avg CPU"
                  value={
                    normalized.candidate.avgCpuPercent > 0
                      ? `${toFixedSafe(normalized.candidate.avgCpuPercent)}%`
                      : "N/A"
                  }
                  positive={
                    normalized.baseline.avgCpuPercent <= 0 ||
                    normalized.candidate.avgCpuPercent <= normalized.baseline.avgCpuPercent * 1.15
                  }
                />
                <DeltaStatCard
                  label="Cold Boot"
                  value={
                    normalized.candidate.bootTimeMs > 0
                      ? `${Math.round(normalized.candidate.bootTimeMs)} ms`
                      : "N/A"
                  }
                  positive={
                    normalized.baseline.bootTimeMs <= 0 ||
                    normalized.candidate.bootTimeMs <= normalized.baseline.bootTimeMs * 1.15
                  }
                />
                <DeltaStatCard
                  label="Payload Parity"
                  value={
                    normalized.candidate.avgBytesPerReq > 0
                      ? `${Math.round(normalized.candidate.avgBytesPerReq)} B`
                      : "N/A"
                  }
                  positive={
                    normalized.baseline.avgBytesPerReq <= 64 ||
                    normalized.candidate.avgBytesPerReq >= normalized.baseline.avgBytesPerReq * 0.25
                  }
                />
              </div>

              {hasWebVitals && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <DeltaStatCard
                    label="Web Vitals LCP"
                    value={`${Math.round(normalized.candidate.lcpMs)} ms`}
                    positive={
                      normalized.baseline.lcpMs <= 0 ||
                      normalized.candidate.lcpMs <= normalized.baseline.lcpMs * 1.15
                    }
                  />
                  <DeltaStatCard
                    label="Web Vitals FCP"
                    value={`${Math.round(normalized.candidate.fcpMs)} ms`}
                    positive={
                      normalized.baseline.fcpMs <= 0 ||
                      normalized.candidate.fcpMs <= normalized.baseline.fcpMs * 1.15
                    }
                  />
                  <DeltaStatCard
                    label="Layout Shift (CLS)"
                    value={toFixedSafe(normalized.candidate.cls, 3)}
                    positive={normalized.candidate.cls <= Math.max(normalized.baseline.cls + 0.05, 0.1)}
                  />
                  <DeltaStatCard
                    label="Blocking Time (TBT)"
                    value={`${Math.round(normalized.candidate.tbtMs)} ms`}
                    positive={
                      normalized.baseline.tbtMs <= 0 ||
                      normalized.candidate.tbtMs <= normalized.baseline.tbtMs * 1.25
                    }
                  />
                </div>
              )}
            </>
          )}

          {isArtifactMode ? (
            <section className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 sm:p-5 min-w-0">
              <h3 className="font-bold text-gray-800 mb-3 sm:mb-4 text-sm sm:text-base">
                Build, Artifact &amp; Resource Breakdown
              </h3>
              <div className="relative h-[230px] sm:h-[320px] min-w-0">
                <Bar
                  data={artifactChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { position: "bottom" } },
                  }}
                />
              </div>
            </section>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
              <section className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 sm:p-5 min-w-0">
                <h3 className="font-bold text-gray-800 mb-3 sm:mb-4 text-sm sm:text-base">Latency Breakdown (ms)</h3>
                <div className="relative h-[230px] sm:h-[320px] min-w-0">
                  <Bar
                    data={latencyBarData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { position: "bottom" } },
                    }}
                  />
                </div>
              </section>

              <section className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 sm:p-5 min-w-0">
                <h3 className="font-bold text-gray-800 mb-3 sm:mb-4 text-sm sm:text-base">Normalized Performance Profile</h3>
                <div className="relative h-[240px] sm:h-[320px] min-w-0">
                  <Radar
                    data={radarData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      scales: {
                        r: {
                          beginAtZero: true,
                          max: 100,
                          ticks: { backdropColor: "transparent", font: { size: 9 } },
                          pointLabels: { font: { size: 10 } },
                        },
                      },
                      plugins: { legend: { position: "bottom" } },
                    }}
                  />
                </div>
              </section>
            </div>
          )}

          <section
            tabIndex={0}
            role="region"
            aria-label="Benchmark metrics comparison table"
            className="bg-white border border-gray-200 rounded-xl overflow-x-auto focus:outline-2 focus:outline-black"
          >
            <table className="w-full text-xs sm:text-sm text-gray-900">
              <thead className="bg-gray-50 text-gray-700 uppercase tracking-wider text-[11px] sm:text-xs">
                <tr>
                  <th scope="col" className="text-left px-3 sm:px-4 py-3 whitespace-nowrap">Metric</th>
                  <th scope="col" className="text-left px-3 sm:px-4 py-3 whitespace-nowrap">{normalized.baselineBranch}</th>
                  <th scope="col" className="text-left px-3 sm:px-4 py-3 whitespace-nowrap">{normalized.candidateBranch}</th>
                  <th scope="col" className="text-left px-3 sm:px-4 py-3 whitespace-nowrap">Delta</th>
                </tr>
              </thead>
              <tbody>
                {!isArtifactMode && (
                  <>
                <MetricRow
                  label="Requests Per Second"
                  baseline={normalized.baseline.requestsPerSecond}
                  candidate={normalized.candidate.requestsPerSecond}
                  unit="req/s"
                  invertGoal={false}
                />
                <MetricRow
                  label="Average Latency"
                  baseline={normalized.baseline.latencyAverage}
                  candidate={normalized.candidate.latencyAverage}
                  unit="ms"
                  invertGoal
                />
                <MetricRow
                  label="P50 Latency"
                  baseline={normalized.baseline.latency50th}
                  candidate={normalized.candidate.latency50th}
                  unit="ms"
                  invertGoal
                />
                <MetricRow
                  label="P95 Latency"
                  baseline={normalized.baseline.latency95th}
                  candidate={normalized.candidate.latency95th}
                  unit="ms"
                  invertGoal
                />
                <MetricRow
                  label="P99 Latency"
                  baseline={normalized.baseline.latency99th}
                  candidate={normalized.candidate.latency99th}
                  unit="ms"
                  invertGoal
                />
                <MetricRow
                  label="Success Rate"
                  baseline={normalized.baseline.successRate}
                  candidate={normalized.candidate.successRate}
                  unit="%"
                  invertGoal={false}
                />
                <MetricRow
                  label="Failed / Non-2xx Requests"
                  baseline={normalized.baseline.non2xx}
                  candidate={normalized.candidate.non2xx}
                  unit="reqs"
                  invertGoal
                />
                <MetricRow
                  label="Tail Amplification (P99/P50)"
                  baseline={normalized.baseline.tailRatio}
                  candidate={normalized.candidate.tailRatio}
                  unit="x"
                  invertGoal
                />
                  </>
                )}
                {hasWebVitals && (
                  <>
                    <MetricRow
                      label="Largest Contentful Paint (LCP)"
                      baseline={normalized.baseline.lcpMs}
                      candidate={normalized.candidate.lcpMs}
                      unit="ms"
                      invertGoal
                    />
                    <MetricRow
                      label="First Contentful Paint (FCP)"
                      baseline={normalized.baseline.fcpMs}
                      candidate={normalized.candidate.fcpMs}
                      unit="ms"
                      invertGoal
                    />
                    <MetricRow
                      label="Cumulative Layout Shift (CLS)"
                      baseline={normalized.baseline.cls}
                      candidate={normalized.candidate.cls}
                      unit=""
                      invertGoal
                    />
                    <MetricRow
                      label="Total Blocking Time (TBT)"
                      baseline={normalized.baseline.tbtMs}
                      candidate={normalized.candidate.tbtMs}
                      unit="ms"
                      invertGoal
                    />
                    <MetricRow
                      label="Browser JS Heap"
                      baseline={normalized.baseline.jsHeapMb}
                      candidate={normalized.candidate.jsHeapMb}
                      unit="MB"
                      invertGoal
                    />
                  </>
                )}
                {(isArtifactMode ||
                  normalized.baseline.artifactSizeKb > 0 ||
                  normalized.candidate.artifactSizeKb > 0) && (
                  <MetricRow
                    label="Artifact / Package Size"
                    baseline={normalized.baseline.artifactSizeKb}
                    candidate={normalized.candidate.artifactSizeKb}
                    unit="KB"
                    invertGoal
                  />
                )}
                <MetricRow
                  label="Peak Memory (RAM)"
                  baseline={normalized.baseline.peakMemoryMb}
                  candidate={normalized.candidate.peakMemoryMb}
                  unit="MB"
                  invertGoal
                />
                <MetricRow
                  label="Avg CPU Load"
                  baseline={normalized.baseline.avgCpuPercent}
                  candidate={normalized.candidate.avgCpuPercent}
                  unit="%"
                  invertGoal
                />
                <MetricRow
                  label="Cold-Start Boot Time"
                  baseline={normalized.baseline.bootTimeMs}
                  candidate={normalized.candidate.bootTimeMs}
                  unit="ms"
                  invertGoal
                />
                <MetricRow
                  label="Build Time"
                  baseline={normalized.baseline.buildTimeMs}
                  candidate={normalized.candidate.buildTimeMs}
                  unit="ms"
                  invertGoal
                />
                <MetricRow
                  label="Static Bundle Size"
                  baseline={normalized.baseline.bundleSizeKb}
                  candidate={normalized.candidate.bundleSizeKb}
                  unit="KB"
                  invertGoal
                />
                {!isArtifactMode && (
                  <MetricRow
                    label="Avg Payload / Req"
                    baseline={normalized.baseline.avgBytesPerReq}
                    candidate={normalized.candidate.avgBytesPerReq}
                    unit="B"
                    invertGoal={false}
                  />
                )}
              </tbody>
            </table>
          </section>
        </div>
      </div>
    </div>
  );
}

function DeltaStatCard({
  label,
  value,
  positive,
}: {
  label: string;
  value: string;
  positive: boolean;
}) {
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-3 sm:p-4 min-w-0">
      <p className="text-[11px] sm:text-xs uppercase tracking-wider text-gray-500 font-mono break-words">{label}</p>
      <p className={`mt-1.5 sm:mt-2 text-lg sm:text-2xl font-bold break-words ${positive ? "text-emerald-600" : "text-red-600"}`}>
        {value}
      </p>
    </div>
  );
}

function MetricRow({
  label,
  baseline,
  candidate,
  unit,
  invertGoal,
}: {
  label: string;
  baseline: number;
  candidate: number;
  unit: string;
  invertGoal: boolean;
}) {
  const delta = percentDelta(baseline, candidate);
  const isGood = invertGoal ? delta <= 0 : delta >= 0;

  return (
    <tr className="border-t border-gray-100">
      <td className="px-3 sm:px-4 py-3 text-gray-700 whitespace-nowrap">{label}</td>
      <td className="px-3 sm:px-4 py-3 font-mono text-gray-900 whitespace-nowrap">
        {toFixedSafe(baseline)} {unit}
      </td>
      <td className="px-3 sm:px-4 py-3 font-mono text-gray-900 whitespace-nowrap">
        {toFixedSafe(candidate)} {unit}
      </td>
      <td className={`px-3 sm:px-4 py-3 font-mono font-bold whitespace-nowrap ${isGood ? "text-emerald-600" : "text-red-600"}`}>
        {toFixedSafe(delta)}%
      </td>
    </tr>
  );
}
