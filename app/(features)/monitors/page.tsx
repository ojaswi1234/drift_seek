/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";
import MonitorCard from "@/components/monitorCard";
import React, { useCallback, useEffect, useRef, useState } from "react";
import WebserverMonitorModal from "@/components/modals/webserver/webserverMonitorModal";
import SurgePredictionModal, {
  HealthAuditReport,
  MonitorSettingsConfig,
} from "@/components/modals/webserver/SurgePredictionModal";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import GlobalLoader from "@/components/GlobalLoader";
import GithubRepoModal, {
  ABTestTriggerOptions,
  GitHubRepo,
} from "@/components/modals/githubRepos/githubrepoModal";
import ABResultStatsModal, { ABResultData } from "@/components/modals/results/ABResultStatsModal";
import { flattenABLogs } from "@/lib/abtest/format";
import { io, Socket } from "socket.io-client";
import { Activity, Eye, RefreshCw, GitBranch, GitCompare } from "lucide-react";

type MonitorSocketPayload = {
  id: string;
  url: string;
  status: "up" | "down" | "online" | "offline" | "pending" | "error";
  latency: number;
  ttfbMs?: number;
  cacheStatus?: string;
  reason: string;
  lastChecked: string;
};

function mergeLiveMetricIntoServer(
  server: any,
  data: {
    status: MonitorSocketPayload["status"];
    latency: number;
    ttfbMs?: number;
    cacheStatus?: string;
    reason: string;
    lastChecked: string;
  }
) {
  const sampleStatus: "up" | "down" =
    data.status === "down" || data.status === "offline" || data.status === "error"
      ? "down"
      : "up";

  return {
    ...server,
    status: data.status,
    latency: data.latency,
    ttfbMs: data.ttfbMs ?? server.ttfbMs,
    cacheStatus: data.cacheStatus ?? server.cacheStatus,
    reason: data.reason,
    lastChecked: data.lastChecked,
    recentSamples: [
      ...(Array.isArray(server.recentSamples) ? server.recentSamples : []),
      {
        timestamp: data.lastChecked || new Date().toISOString(),
        latencyMs: Number(data.latency || 0),
        ttfbMs: Number(data.ttfbMs || data.latency || 0),
        status: sampleStatus,
        mode: server.mode || "baseline",
      },
    ].slice(-15),
  };
}

export default function Page() {
  const router = useRouter();
  const [website, setWebsite] = useState<any[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [monitorsError, setMonitorsError] = useState<string | null>(null);
  const [isSocketConnected, setIsSocketConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);

  const [isSurgeModalOpen, setIsSurgeModalOpen] = useState(false);
  const [surgeModalTab, setSurgeModalTab] = useState<"telemetry" | "config">("telemetry");
  const [selectedMonitor, setSelectedMonitor] = useState<{
    id: string;
    name?: string;
    url: string;
  } | null>(null);

  const [container, setContainer] = useState<ABResultData[]>([]);
  const [selectedResult, setSelectedResult] = useState<ABResultData | null>(null);
  const [isGithubModalOpen, setIsGithubModalOpen] = useState(false);
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [reposError, setReposError] = useState<string | null>(null);
  const [isFetchingRepos, setIsFetchingRepos] = useState(false);

  const [isEngineRunning, setIsEngineRunning] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState(false);
  const pollingIntervalRef = useRef<number | null>(null);
  const pollingTargetRef = useRef<string | null>(null);
  const pollingBaselineRef = useRef<number>(0);
  const isPollingInFlightRef = useRef(false);

  const { status } = useSession({
    required: true,
    onUnauthenticated() {
      router.replace("/");
    },
  });

  const fetchMonitors = useCallback(async (signal?: AbortSignal, silent = false) => {
    if (!silent) {
      setIsLoading(true);
    } else {
      setIsBackgroundSyncing(true);
    }
    setMonitorsError(null);
    try {
      const res = await fetch("/api/database", {
        cache: "no-store",
        signal,
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Failed to fetch monitors (${res.status}): ${text}`);
      }
      const data = await res.json();
      const webServersData = Array.isArray(data) ? data : data.webservers || [];
      setWebsite(webServersData);
      setLastSyncedAt(new Date().toISOString());
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      console.error("Failed to fetch monitors:", err);
      if (!silent) {
        setMonitorsError("Unable to load monitors. Please try refreshing.");
      }
    } finally {
      if (!silent) {
        setIsLoading(false);
      } else {
        setIsBackgroundSyncing(false);
      }
    }
  }, []);

  const fetchABResults = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/abtest/results", { cache: "no-store", signal });
      if (!res.ok) return;
      const data = await res.json();
      setContainer(flattenABLogs(data?.data || []));
    } catch (err: any) {
      if (err?.name !== "AbortError") {
        console.error("Failed to load A/B results:", err);
      }
    }
  }, []);

  useEffect(() => {
    if (status !== "authenticated") return;
    const controller = new AbortController();
    fetchMonitors(controller.signal, false);
    fetchABResults(controller.signal);

    // Silent background auto-refresh so serverless deployments stay up to date without WebSocket
    const syncMs = isSocketConnected ? 60_000 : 30_000;
    const syncTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchMonitors(undefined, true);
      }
    }, syncMs);

    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        fetchMonitors(undefined, true);
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      controller.abort();
      clearInterval(syncTimer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [status, isSocketConnected, fetchMonitors, fetchABResults]);

  useEffect(() => {
    if (status !== "authenticated") return;
    let isMounted = true;
    let socket: Socket | null = null;

    const handleMetricUpdate = (data: MonitorSocketPayload) => {
      if (!data?.id) return;
      setWebsite((prev: any[]) =>
        prev.map((server) =>
          server._id === data.id ? mergeLiveMetricIntoServer(server, data) : server
        )
      );
    };

    const connectSocket = async () => {
      const externalSocketUrl = process.env.NEXT_PUBLIC_SOCKET_URL;
      const isLocalDev =
        typeof window !== "undefined" &&
        (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

      if (externalSocketUrl) {
        socket = io(externalSocketUrl, {
          transports: ["websocket", "polling"],
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
        });
      } else if (isLocalDev) {
        await fetch("/api/socket").catch(() => {});
        if (!isMounted) return;
        socket = io({
          path: "/api/socketio",
          transports: ["polling", "websocket"],
          reconnection: true,
          reconnectionAttempts: 5,
          reconnectionDelay: 1000,
        });
      } else {
        // Serverless production without standalone NEXT_PUBLIC_SOCKET_URL relies on silent 30s polling
        return;
      }

      if (!isMounted || !socket) {
        socket?.disconnect();
        return;
      }

      socketRef.current = socket;
      socket.on("connect", () => setIsSocketConnected(true));
      socket.on("disconnect", () => setIsSocketConnected(false));
      socket.on("monitor:metric", handleMetricUpdate);
      socket.on("monitor_update", handleMetricUpdate);
    };

    connectSocket();

    return () => {
      isMounted = false;
      if (socket) {
        socket.off("connect");
        socket.off("disconnect");
        socket.off("monitor:metric");
        socket.off("monitor_update");
        socket.disconnect();
      }
      socketRef.current = null;
    };
  }, [status]);

  const handleOpenSurgeModal = (
    monitor: { id: string; name?: string; url: string },
    initialTab: "telemetry" | "config" = "telemetry"
  ) => {
    setSelectedMonitor(monitor);
    setSurgeModalTab(initialTab);
    setIsSurgeModalOpen(true);
  };

  const handleCloseSurgeModal = () => {
    setIsSurgeModalOpen(false);
    setSelectedMonitor(null);
  };

  const handleSaveSurgeConfig = async (
    monitorId: string,
    config: Partial<MonitorSettingsConfig>
  ) => {
    const res = await fetch(`/api/monitor/${monitorId}/surge-config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to save config");
    setWebsite((prev) =>
      prev.map((server) =>
        server._id === monitorId
          ? {
              ...server,
              checkIntervalMinutes:
                config.checkIntervalMinutes ?? server.checkIntervalMinutes,
            }
          : server
      )
    );
  };

  const handleGenerateReadinessReport = async (
    monitorId: string
  ): Promise<HealthAuditReport | null> => {
    const res = await fetch(`/api/monitor/${monitorId}/readiness-report`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to run health audit");
    return data as HealthAuditReport;
  };

  const handleTriggerCheck = async (monitorId: string): Promise<void> => {
    const res = await fetch(`/api/monitor/${monitorId}/trigger-check`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.message || "Failed to trigger check");
    }
    if (data?.monitor) {
      setWebsite((prev) =>
        prev.map((server) =>
          server._id === monitorId ? mergeLiveMetricIntoServer(server, data.monitor) : server
        )
      );
    }
  };

  const handleOpenGithubModal = async () => {
    setIsGithubModalOpen(true);
    setIsFetchingRepos(true);
    setReposError(null);
    try {
      const res = await fetch("/api/github/repos");
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to fetch GitHub repositories");
      }
      setRepos(Array.isArray(data) ? data : []);
    } catch (err: any) {
      console.error("Failed to fetch repos:", err);
      setRepos([]);
      setReposError(err?.message || "Unable to fetch repositories");
    } finally {
      setIsFetchingRepos(false);
    }
  };

  const startPolling = (githubUrl: string, runId?: string) => {
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }

    pollingTargetRef.current = githubUrl;
    pollingBaselineRef.current = Date.now();
    isPollingInFlightRef.current = false;

    const poll = async () => {
      if (pollingTargetRef.current !== githubUrl || isPollingInFlightRef.current) return;
      isPollingInFlightRef.current = true;

      try {
        const res = await fetch(`/api/abtest/results?url=${encodeURIComponent(githubUrl)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          const flattened = flattenABLogs(data?.data || []);
          if (flattened.length > 0) {
            setContainer((prev) => {
              const merged = [...flattened, ...prev.filter((p) => p.githubUrl !== githubUrl)];
              return merged.sort(
                (a, b) => new Date(b.testedAt).getTime() - new Date(a.testedAt).getTime()
              );
            });

            const matchedRun = runId
              ? flattened.find((r) => r.metrics?.runId === runId)
              : flattened.find(
                  (r) => new Date(r.testedAt).getTime() >= pollingBaselineRef.current - 5000
                );

            const isTerminal =
              matchedRun &&
              matchedRun.metrics?.status !== "queued" &&
              matchedRun.metrics?.status !== "running";

            if (isTerminal) {
              if (matchedRun.metrics?.status === "failed" && matchedRun.metrics?.failureReason) {
                setEngineError(matchedRun.metrics.failureReason);
              }
              setIsEngineRunning(false);
              if (pollingIntervalRef.current) {
                clearInterval(pollingIntervalRef.current);
                pollingIntervalRef.current = null;
              }
              return;
            }
          }
        }
      } catch (err) {
        console.error("Polling error:", err);
      } finally {
        isPollingInFlightRef.current = false;
      }

      if (Date.now() - pollingBaselineRef.current > 10 * 60 * 1000) {
        setEngineError("Test timed out after 10 minutes");
        setIsEngineRunning(false);
        if (pollingIntervalRef.current) {
          clearInterval(pollingIntervalRef.current);
          pollingIntervalRef.current = null;
        }
      }
    };

    pollingIntervalRef.current = window.setInterval(poll, 5000);
    poll();
  };

  const handleRunABTest = async (
    githubUrl: string,
    branches: string[],
    options?: ABTestTriggerOptions
  ) => {
    setIsEngineRunning(true);
    setEngineError(null);

    try {
      const res = await fetch("/api/abtest/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          githubUrl,
          branches,
          ...(options?.gateMode ? { gateMode: options.gateMode } : {}),
          ...(options?.platform ? { platform: options.platform } : {}),
          ...(options?.testPath ? { testPath: options.testPath } : {}),
          ...(options?.port ? { port: options.port } : {}),
          ...(options?.buildCommand ? { buildCommand: options.buildCommand } : {}),
          ...(options?.startCommand ? { startCommand: options.startCommand } : {}),
          ...(options?.runtimeEnv?.length ? { runtimeEnv: options.runtimeEnv } : {}),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || data?.message || "Failed to trigger A/B test");
      }

      setIsGithubModalOpen(false);
      startPolling(githubUrl, data?.runId);
    } catch (err: any) {
      setEngineError(err?.message || "Failed to trigger A/B test");
      setIsEngineRunning(false);
      throw err;
    }
  };

  useEffect(() => {
    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
      }
    };
  }, []);

  if (status === "loading") {
    return (
      <div className="min-h-dvh w-full bg-gray-50 text-gray-900 flex items-center justify-center pl-12 sm:pl-16 lg:pl-18">
        <GlobalLoader />
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-gray-50 text-gray-900 font-sans pl-12 sm:pl-16 md:pl-16 lg:pl-18">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 sm:mb-8">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-orbitron tracking-tight text-gray-900">
              System Monitors
            </h1>
            <p className="mt-1 text-sm text-gray-500">
              Real-time infrastructure monitoring & A/B testing
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div
              className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-mono uppercase tracking-wider ${
                isSocketConnected ? "bg-green-100 text-green-800" : "bg-blue-50 text-blue-800 border border-blue-200"
              }`}
              title={lastSyncedAt ? `Last synced at ${new Date(lastSyncedAt).toLocaleTimeString()}` : undefined}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isSocketConnected
                    ? "bg-green-500 animate-pulse"
                    : isBackgroundSyncing
                      ? "bg-blue-500 animate-ping"
                      : "bg-blue-500"
                }`}
              />
              {isSocketConnected ? "Live Stream" : "Auto-Sync 30s"}
            </div>
            <button
              type="button"
              onClick={handleOpenGithubModal}
              className="px-3.5 sm:px-4 py-2 min-h-10 bg-black text-white text-xs sm:text-sm font-mono uppercase tracking-wider rounded-lg hover:bg-zinc-800 disabled:opacity-50 transition-colors flex items-center gap-2 cursor-pointer"
              disabled={isEngineRunning}
            >
              <GitCompare className="w-4 h-4 shrink-0" />
              A/B Test
            </button>
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="px-3.5 sm:px-4 py-2 min-h-10 bg-white text-black text-xs sm:text-sm font-mono uppercase tracking-wider rounded-lg border border-gray-200 hover:bg-gray-50 transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Activity className="w-4 h-4 shrink-0" />
              Add Monitor
            </button>
          </div>
        </div>

        {monitorsError && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 font-mono break-words">
            {monitorsError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
          <div className="lg:col-span-2 min-w-0">
            <div className="bg-white border border-gray-100 rounded-xl p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-5 sm:mb-6">
                <h2 className="text-base sm:text-lg font-bold font-orbitron tracking-wide text-gray-900">
                  WebServer Monitors
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fetchMonitors()}
                    aria-label="Refresh monitors"
                    className="p-2 min-w-9 min-h-9 flex items-center justify-center text-gray-400 hover:text-gray-800 hover:bg-gray-100 rounded-md transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
                  </button>
                  <span className="text-sm text-gray-500 font-mono">
                    {website.length} monitors
                  </span>
                </div>
              </div>

              {isLoading ? (
                <div className="space-y-4">
                  {[...Array(3)].map((_, i) => (
                    <div key={i} className="animate-pulse">
                      <div className="h-32 bg-gray-100 rounded-lg" />
                    </div>
                  ))}
                </div>
              ) : website.length === 0 ? (
                <div className="text-center py-12">
                  <Eye className="w-12 h-12 mx-auto text-gray-300 mb-4" />
                  <p className="text-gray-500 mb-4">No monitors configured</p>
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(true)}
                    className="px-4 py-2 bg-black text-white text-sm font-mono uppercase tracking-wider rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    Add First Monitor
                  </button>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {website.map((server: any) => (
                    <MonitorCard
                      key={server._id}
                      id={server._id}
                      name={server.name}
                      url={server.url}
                      status={server.status}
                      reason={server.reason}
                      latency={server.latency}
                      ttfbMs={server.ttfbMs}
                      cacheStatus={server.cacheStatus}
                      checkIntervalMinutes={server.checkIntervalMinutes}
                      latencyThresholdMs={server.latencyThresholdMs}
                      lastChecked={server.lastChecked}
                      recentSamples={server.recentSamples}
                      onCheck={handleTriggerCheck}
                      onDelete={(deletedId) =>
                        setWebsite((prev) => prev.filter((s) => s._id !== deletedId))
                      }
                      onOpenSurgeModal={handleOpenSurgeModal}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          <aside className="bg-white border border-gray-100 rounded-xl p-4 sm:p-6 flex flex-col min-w-0 h-[420px] sm:h-[520px] lg:h-[600px]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5 sm:mb-6 shrink-0">
              <h2 className="text-base sm:text-lg font-bold font-orbitron tracking-wide text-gray-900">
                A/B Test Engine
              </h2>
              {isEngineRunning && (
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Running...
                </div>
              )}
            </div>

            {engineError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 font-mono break-words">
                {engineError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-4">
              {container.length === 0 && !isEngineRunning ? (
                <div className="text-center py-12 text-gray-400">
                  <GitBranch className="w-12 h-12 mx-auto mb-3 opacity-50" />
                  <p className="text-sm">No test results yet</p>
                  <p className="text-xs mt-1">Run an A/B test to see results</p>
                </div>
              ) : (
                container.map((item, idx) => (
                  <div
                    key={`${item.githubUrl}-${item.testedAt}-${idx}`}
                    className="border border-gray-100 rounded-lg p-4 hover:border-gray-200 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-gray-500 font-mono uppercase tracking-wider mb-1 truncate">
                          {item.githubUrl.replace("https://github.com/", "")}
                        </p>
                        <p className="text-sm font-medium text-gray-900 truncate">
                          {item.metrics?.baselineBranch || "baseline"} vs{" "}
                          {item.metrics?.candidateBranch || "candidate"}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-1 text-xs font-bold rounded-full shrink-0 ${
                          item.metrics?.status === "queued" || item.metrics?.status === "running"
                            ? "bg-amber-100 text-amber-800"
                            : item.metrics?.status !== "failed" && item.metrics?.passed === true
                              ? "bg-green-100 text-green-700"
                              : "bg-red-100 text-red-700"
                        }`}
                      >
                        {item.metrics?.status === "queued" || item.metrics?.status === "running"
                          ? "QUEUED"
                          : item.metrics?.status !== "failed" && item.metrics?.passed === true
                            ? "PASSED"
                            : "FAILED"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-px bg-gray-100 border border-gray-100 overflow-hidden rounded-md my-4">
                      <div className="bg-white p-3 flex flex-col justify-center min-w-0">
                        <span className="text-[10px] text-gray-500 font-mono uppercase tracking-wider mb-1">
                          Branch A
                        </span>
                        <span className="text-sm font-bold font-orbitron text-black truncate">
                          {item.metrics?.baselineBranch || "N/A"}
                        </span>
                      </div>
                      <div className="bg-white p-3 flex flex-col justify-center min-w-0">
                        <span className="text-[10px] text-gray-500 font-mono uppercase tracking-wider mb-1">
                          Branch B
                        </span>
                        <span className="text-sm font-bold font-orbitron text-black truncate">
                          {item.metrics?.candidateBranch || "N/A"}
                        </span>
                      </div>
                    </div>

                    {(item.metrics?.platform || item.metrics?.detectedStack || item.metrics?.gateMode) && (
                      <div className="flex flex-wrap items-center gap-1.5 mb-3">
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
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
                      <button
                        type="button"
                        onClick={() => setSelectedResult(item)}
                        className="px-3 py-1.5 min-h-9 text-xs font-mono bg-black text-white rounded hover:bg-zinc-800 transition-colors cursor-pointer"
                      >
                        View Details
                      </button>
                      <span className="text-[10px] text-gray-400 font-mono break-words">
                        {item.testedAt ? new Date(item.testedAt).toLocaleString() : ""}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>

        <WebserverMonitorModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          onSuccess={() => fetchMonitors()}
        />

        <SurgePredictionModal
          isOpen={isSurgeModalOpen}
          onClose={handleCloseSurgeModal}
          monitor={selectedMonitor}
          initialTab={surgeModalTab}
          onSaveConfig={handleSaveSurgeConfig}
          onGenerateReport={handleGenerateReadinessReport}
          onTriggerCheck={handleTriggerCheck}
        />

        <GithubRepoModal
          isOpen={isGithubModalOpen}
          onClose={() => setIsGithubModalOpen(false)}
          onRunTest={handleRunABTest}
          repos={repos}
          isLoading={isFetchingRepos}
          error={reposError}
        />

        <ABResultStatsModal
          isOpen={!!selectedResult}
          onClose={() => setSelectedResult(null)}
          data={selectedResult}
        />
      </div>
    </div>
  );
}
