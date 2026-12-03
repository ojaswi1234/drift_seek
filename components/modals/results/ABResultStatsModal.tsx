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
};

type TestMetrics = {
  runId?: string;
  status?: "queued" | "running" | "completed" | "failed";
  baselineBranch?: string;
  candidateBranch?: string;
  detectedStack?: string;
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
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

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ab-stats-modal-title"
        className="relative w-full max-w-7xl max-h-[92vh] overflow-hidden bg-white text-gray-900 border border-gray-200 rounded-2xl shadow-2xl flex flex-col"
      >
        <div className="px-6 sm:px-8 py-6 border-b border-gray-200 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="ab-stats-modal-title"
              className="text-2xl font-orbitron font-bold tracking-wide text-black truncate"
            >
              Results Stats Dashboard
            </h2>
            <p className="text-sm font-mono text-gray-500 mt-2 truncate">{normalized.repoName}</p>
            <div className="flex flex-wrap items-center gap-2.5 mt-3 text-xs font-mono text-gray-600">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-gray-200 bg-gray-50">
                <GitBranch size={13} /> {normalized.baselineBranch}
              </span>
              <span>vs</span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-gray-200 bg-gray-50">
                <GitBranch size={13} /> {normalized.candidateBranch}
              </span>
              {normalized.detectedStack && (
                <span className="px-2 py-0.5 rounded bg-zinc-900 text-white">
                  {normalized.detectedStack}
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                {normalized.gateMode}
              </span>
              <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700">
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
              className={`inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded ${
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
              className="p-2 text-gray-400 hover:text-black hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
              aria-label="Close stats modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto overscroll-contain p-6 sm:p-8 space-y-8 scrollbtn">
          {normalized.failureReason && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs font-mono text-red-800">
              <strong>Gate / Sandbox Note:</strong> {normalized.failureReason}
            </div>
          )}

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

          <div className="grid lg:grid-cols-2 gap-6">
            <section className="bg-gray-50 border border-gray-200 rounded-xl p-5">
              <h3 className="font-bold text-gray-800 mb-4">Latency Breakdown (ms)</h3>
              <div className="h-[320px]">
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

            <section className="bg-gray-50 border border-gray-200 rounded-xl p-5">
              <h3 className="font-bold text-gray-800 mb-4">Normalized Performance Profile</h3>
              <div className="h-[320px]">
                <Radar
                  data={radarData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                      r: {
                        beginAtZero: true,
                        max: 100,
                        ticks: { backdropColor: "transparent" },
                      },
                    },
                    plugins: { legend: { position: "bottom" } },
                  }}
                />
              </div>
            </section>
          </div>

          <section className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm text-gray-900">
              <thead className="bg-gray-50 text-gray-700 uppercase tracking-wider text-xs">
                <tr>
                  <th scope="col" className="text-left px-4 py-3">Metric</th>
                  <th scope="col" className="text-left px-4 py-3">{normalized.baselineBranch}</th>
                  <th scope="col" className="text-left px-4 py-3">{normalized.candidateBranch}</th>
                  <th scope="col" className="text-left px-4 py-3">Delta</th>
                </tr>
              </thead>
              <tbody>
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
                <MetricRow
                  label="Avg Payload / Req"
                  baseline={normalized.baseline.avgBytesPerReq}
                  candidate={normalized.candidate.avgBytesPerReq}
                  unit="B"
                  invertGoal={false}
                />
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
    <div className="bg-white border border-gray-200 rounded-lg p-4">
      <p className="text-xs uppercase tracking-wider text-gray-500 font-mono">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${positive ? "text-emerald-600" : "text-red-600"}`}>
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
      <td className="px-4 py-3 text-gray-700">{label}</td>
      <td className="px-4 py-3 font-mono text-gray-900">
        {toFixedSafe(baseline)} {unit}
      </td>
      <td className="px-4 py-3 font-mono text-gray-900">
        {toFixedSafe(candidate)} {unit}
      </td>
      <td className={`px-4 py-3 font-mono font-bold ${isGood ? "text-emerald-600" : "text-red-600"}`}>
        {toFixedSafe(delta)}%
      </td>
    </tr>
  );
}
