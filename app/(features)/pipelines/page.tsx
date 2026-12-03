/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import React, { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { Bot, CheckCircle2, AlertTriangle, GitBranch, RefreshCw, Clock } from "lucide-react";
import GlobalLoader from "@/components/GlobalLoader";
import ABResultStatsModal, { ABResultData } from "@/components/modals/results/ABResultStatsModal";
import { flattenABLogs } from "@/lib/abtest/format";

export default function PipelinesPage() {
  const router = useRouter();
  const { status } = useSession({
    required: true,
    onUnauthenticated() {
      router.replace("/");
    },
  });

  const [results, setResults] = useState<ABResultData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedResult, setSelectedResult] = useState<ABResultData | null>(null);

  const loadPipelines = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/abtest/results", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to fetch pipeline history");
      const data = await res.json();
      setResults(flattenABLogs(data?.data || []));
    } catch (err: any) {
      setError(err?.message || "Unable to load pipelines");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (status === "authenticated") {
      loadPipelines();
    }
  }, [status]);

  if (status === "loading") {
    return (
      <div className="min-h-dvh w-full bg-white text-zinc-900 flex items-center justify-center pl-12 sm:pl-16 lg:pl-18">
        <GlobalLoader />
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-gray-50 text-gray-900 pl-12 sm:pl-16 md:pl-16 lg:pl-18">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 sm:mb-8">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-orbitron tracking-tight text-gray-900 flex items-center gap-2.5 sm:gap-3">
              <Bot className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
              <span>A/B Test Pipelines</span>
            </h1>
            <p className="mt-1 text-sm text-gray-500">
              Your sandboxed multi-stack A/B performance runs (strictly scoped to your account)
            </p>
          </div>
          <button
            type="button"
            onClick={loadPipelines}
            disabled={isLoading}
            className="px-4 py-2 bg-black text-white text-xs font-mono uppercase tracking-wider rounded-lg hover:bg-zinc-800 disabled:opacity-50 transition-colors flex items-center gap-2 cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <details className="mb-8 rounded-xl border border-gray-200 bg-white shadow-sm group">
          <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-4 text-xs font-mono uppercase tracking-wider text-gray-800 hover:bg-gray-50 rounded-xl">
            <span>GitHub PR Automation &amp; .driftseek.yml Setup Guide</span>
            <span className="text-[11px] text-gray-500 normal-case font-sans">
              Web, Mobile, Desktop &amp; PR Benchmark Gate (Vitals, RAM, Artifact Size, Boot, P99)
            </span>
          </summary>
          <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-gray-100 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs text-gray-600">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 mb-1.5">1. Multi-Platform .driftseek.yml Config</p>
              <p className="mb-2">
                Supports <code className="px-1 py-0.5 bg-gray-100 rounded">web-backend</code>,{" "}
                <code className="px-1 py-0.5 bg-gray-100 rounded">web-frontend</code> (Chromium Web Vitals),{" "}
                <code className="px-1 py-0.5 bg-gray-100 rounded">mobile</code> (Flutter / RN / Expo / Android), and{" "}
                <code className="px-1 py-0.5 bg-gray-100 rounded">desktop</code> (Electron / Tauri).
              </p>
              <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-100 font-mono text-[11px] overflow-x-auto leading-relaxed">{`platform: auto
test_path: /api/health
gate_mode: regression-guard
max_memory_delta_percent: 35
max_artifact_delta_percent: 15
max_lcp_delta_percent: 25`}</pre>
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 mb-1.5">2. Automated Pull Request Gate (.github/workflows/ab-pr-gate.yml)</p>
              <p className="mb-2">
                Every same-repo Pull Request runs two isolated jobs: an untrusted secret-free benchmark sandbox (<code className="px-1 py-0.5 bg-gray-100 rounded">permissions: {}</code>) measuring HTTP load + Browser Web Vitals or Mobile/Desktop build &amp; artifact size, Peak RAM, CPU, and Cold Boot, then posts a Markdown comparison table directly on the PR.
              </p>
              <p className="text-[11px] text-gray-500">
                To also sync PR gate runs into this dashboard, configure repository variable <code className="px-1 py-0.5 bg-gray-100 rounded">SEEK_API_URL</code> and secret <code className="px-1 py-0.5 bg-gray-100 rounded">SEEK_API_TOKEN</code>. Fork PRs are skipped automatically for secret safety.
              </p>
            </div>
          </div>
        </details>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 font-mono break-words">
            {error}
          </div>
        )}

        {isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[...Array(3)].map((_, idx) => (
              <div key={idx} className="h-44 bg-white border border-gray-100 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : results.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-xl p-12 text-center">
            <GitBranch className="w-12 h-12 mx-auto text-gray-300 mb-4" />
            <h2 className="text-lg font-orbitron font-bold text-gray-800 mb-2">
              No Pipeline Runs Yet
            </h2>
            <p className="text-sm text-gray-500">
              Trigger an A/B performance test from the Monitors page to compare branches.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {results.map((item, idx) => {
              const runStatus = item.metrics?.status || "completed";
              const isQueued = runStatus === "queued" || runStatus === "running";
              const passed = runStatus !== "failed" && !isQueued && item.metrics?.passed === true;

              return (
                <div
                  key={`${item.githubUrl}-${item.metrics?.runId || item.testedAt}-${idx}`}
                  className="bg-white border border-gray-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between shadow-sm hover:shadow-md transition-shadow min-w-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <p className="text-xs font-mono text-gray-500 truncate min-w-0 flex-1">
                        {item.githubUrl.replace("https://github.com/", "")}
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded-full shrink-0 ${
                          isQueued
                            ? "bg-amber-100 text-amber-800"
                            : passed
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-red-100 text-red-700"
                        }`}
                      >
                        {isQueued ? (
                          <Clock size={12} />
                        ) : passed ? (
                          <CheckCircle2 size={12} />
                        ) : (
                          <AlertTriangle size={12} />
                        )}
                        {isQueued ? "Queued" : passed ? "Passed" : "Failed"}
                      </span>
                    </div>
                    <p className="font-orbitron font-bold text-sm text-gray-900 truncate mb-2">
                      {item.metrics?.baselineBranch || "baseline"} vs{" "}
                      {item.metrics?.candidateBranch || "candidate"}
                    </p>
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {item.metrics?.platform && (
                        <span className="px-2 py-0.5 text-[10px] font-mono bg-blue-50 text-blue-700 rounded uppercase">
                          {item.metrics.platform}
                        </span>
                      )}
                      {item.metrics?.detectedStack && (
                        <span className="px-2 py-0.5 text-[10px] font-mono bg-zinc-100 text-zinc-700 rounded">
                          {item.metrics.detectedStack}
                        </span>
                      )}
                      {item.metrics?.gateMode && (
                        <span className="px-2 py-0.5 text-[10px] font-mono bg-gray-100 text-gray-600 rounded">
                          {item.metrics.gateMode}
                        </span>
                      )}
                    </div>
                    {item.metrics?.failureReason && (
                      <p className="text-[11px] font-mono text-red-600 line-clamp-2 mb-2 break-words">
                        {item.metrics.failureReason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-gray-100">
                    <span className="text-[11px] font-mono text-gray-400 break-words">
                      {item.testedAt ? new Date(item.testedAt).toLocaleString() : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedResult(item)}
                      className="px-3 py-1.5 min-h-9 text-xs font-mono bg-black text-white rounded hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <ABResultStatsModal
          isOpen={!!selectedResult}
          onClose={() => setSelectedResult(null)}
          data={selectedResult}
        />
      </div>
    </div>
  );
}
