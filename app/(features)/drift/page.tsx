"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import {
  Search,
  Container,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  FileCode,
  ShieldAlert,
  FileJson,
  Upload,
} from "lucide-react";
import GlobalLoader from "@/components/GlobalLoader";

interface GitHubRepo {
  id: number;
  name: string;
  owner: { login: string };
  html_url: string;
}

interface GitHubBranch {
  name: string;
}

interface LiveContainer {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: string;
  status: string;
}

interface DriftItem {
  category: "ENV" | "RESOURCE" | "PORT" | "IMAGE" | "WORKDIR";
  key: string;
  driftType: "ADDED_IN_LIVE" | "MISSING_IN_LIVE" | "MODIFIED";
  severity: "critical" | "warning" | "info";
  expected: string;
  actual: string;
  message: string;
}

interface DriftResponse {
  sourceMode?: "snapshot" | "daemon";
  repo: string;
  branch: string;
  filePath: string;
  checkedAt: string;
  alertSent?: boolean;
  alertNote?: string;
  report: {
    status: "IN_SYNC" | "DRIFT_DETECTED";
    driftCount: number;
    drifts: DriftItem[];
  };
  gitSpec: {
    sourceType: "dockerfile" | "compose";
    resolvedServiceName?: string | null;
    image: string | null;
    ports: string[];
    workdir: string | null;
    memoryLimitMb: number | null;
    cpus: number | null;
    envCount: number;
    envKeys: string[];
    envFiles?: string[];
  };
  live: {
    id: string;
    name: string;
    image: string;
    running: boolean;
    ports: string[];
    workdir: string | null;
    memoryLimitMb: number | null;
    cpus: number | null;
    envCount: number;
  };
}

export default function DriftEnginePage() {
  const router = useRouter();
  const { status } = useSession({
    required: true,
    onUnauthenticated() {
      router.replace("/");
    },
  });

  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepoKey, setSelectedRepoKey] = useState("");
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState("");
  const [filePath, setFilePath] = useState("Dockerfile");
  const [serviceName, setServiceName] = useState("");
  const [alertOnDrift, setAlertOnDrift] = useState(false);
  const [telegramChatId, setTelegramChatId] = useState("");

  const [inputMode, setInputMode] = useState<"snapshot" | "daemon">("snapshot");
  const [inspectJson, setInspectJson] = useState("");

  const [containers, setContainers] = useState<LiveContainer[]>([]);
  const [dockerAvailable, setDockerAvailable] = useState<boolean>(false);
  const [restrictedByPolicy, setRestrictedByPolicy] = useState<boolean>(false);
  const [dockerError, setDockerError] = useState<string | null>(null);
  const [selectedContainerId, setSelectedContainerId] = useState("");

  const [isLoadingRepos, setIsLoadingRepos] = useState(false);
  const [isLoadingBranches, setIsLoadingBranches] = useState(false);
  const [isLoadingContainers, setIsLoadingContainers] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DriftResponse | null>(null);

  const fetchContainers = useCallback(async () => {
    setIsLoadingContainers(true);
    setDockerError(null);
    try {
      const res = await fetch("/api/drift/containers", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to load Docker containers");
      }
      const available = Boolean(data.dockerAvailable);
      const list = Array.isArray(data.containers) ? (data.containers as LiveContainer[]) : [];
      setDockerAvailable(available);
      setRestrictedByPolicy(Boolean(data.restrictedByTenantPolicy));
      setContainers(list);
      if (!available && data.error) {
        setDockerError(data.error);
      }
      if (list.length > 0) {
        setSelectedContainerId((prev) => prev || list[0].id);
        setInputMode("daemon");
      }
    } catch (err) {
      setDockerAvailable(false);
      setDockerError(err instanceof Error ? err.message : "Docker daemon unavailable");
    } finally {
      setIsLoadingContainers(false);
    }
  }, []);

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;

    const loadInitial = async () => {
      setIsLoadingRepos(true);
      try {
        const res = await fetch("/api/github/repos", { cache: "no-store" });
        const data = await res.json();
        if (!cancelled && res.ok && Array.isArray(data)) {
          setRepos(data);
          if (data.length > 0) {
            setSelectedRepoKey(`${data[0].owner.login}/${data[0].name}`);
          }
        }
      } catch (err) {
        console.error("Failed to load repos:", err);
      } finally {
        if (!cancelled) setIsLoadingRepos(false);
      }
    };

    loadInitial();
    fetchContainers();

    return () => {
      cancelled = true;
    };
  }, [status, fetchContainers]);

  useEffect(() => {
    if (!selectedRepoKey || status !== "authenticated") return;
    const [owner, repo] = selectedRepoKey.split("/");
    if (!owner || !repo) return;

    let cancelled = false;
    setIsLoadingBranches(true);
    setBranches([]);
    setSelectedBranch("");

    fetch(
      `/api/gitbranch?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`,
      { cache: "no-store" }
    )
      .then((res) => res.json().then((d) => ({ ok: res.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (ok && Array.isArray(d)) {
          setBranches(d);
          if (d.length > 0) {
            const preferred =
              d.find((b: GitHubBranch) => b.name === "main" || b.name === "master") || d[0];
            setSelectedBranch(preferred.name);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoadingBranches(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRepoKey, status]);

  const handleSnapshotUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setInspectJson(text);
      setError(null);
    } catch {
      setError("Failed to read uploaded inspect JSON file.");
    }
  };

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    const [owner, repo] = selectedRepoKey.split("/");
    if (!owner || !repo || !selectedBranch) {
      setError("Select a GitHub repository and branch.");
      return;
    }

    if (inputMode === "daemon" && !selectedContainerId) {
      setError("Select a live Docker container or switch to Inspect Snapshot mode.");
      return;
    }
    if (inputMode === "snapshot" && !inspectJson.trim()) {
      setError("Paste or upload the output of `docker inspect <container>` to run drift scan.");
      return;
    }

    setIsScanning(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch("/api/drift/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner,
          repo,
          branch: selectedBranch,
          filePath: filePath.trim() || "Dockerfile",
          ...(inputMode === "daemon"
            ? { containerId: selectedContainerId }
            : { inspectJson: inspectJson.trim() }),
          serviceName: serviceName.trim() || undefined,
          alertOnDrift,
          telegramChatId: telegramChatId.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Drift scan failed");
      }
      setResult(data as DriftResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Drift scan failed");
    } finally {
      setIsScanning(false);
    }
  };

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
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl sm:text-3xl font-bold font-orbitron tracking-tight text-gray-900 flex items-center gap-2.5 sm:gap-3">
                <Search className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
                <span>Drift Detection Engine</span>
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Zero-Leakage Active
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Compare live Docker container configuration &amp; resource limits against your official GitHub repository
            </p>
          </div>
          <button
            type="button"
            onClick={fetchContainers}
            disabled={isLoadingContainers}
            className="px-4 py-2 bg-white border border-gray-200 text-black text-xs font-mono uppercase tracking-wider rounded-lg hover:bg-gray-100 transition-colors flex items-center gap-2 cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingContainers ? "animate-spin" : ""}`} />
            Refresh Docker
          </button>
        </div>

        <div className="mb-6 rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-zinc-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-gray-900 font-orbitron">
                Tenant-Isolated Inspection &amp; Secret Redaction
              </h2>
              <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                Supports local/owned Docker daemons (scoped by{" "}
                <code className="px-1 py-0.5 rounded bg-gray-100 font-mono text-xs">driftseek.owner</code> label) or
                serverless{" "}
                <code className="px-1 py-0.5 rounded bg-gray-100 font-mono text-xs">docker inspect &lt;container&gt;</code>{" "}
                JSON snapshots without burdening shared infrastructure. All sensitive keys and credential URLs are
                redacted before comparison or display.
              </p>
            </div>
          </div>
        </div>

        {restrictedByPolicy && inputMode === "daemon" && (
          <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Shared Host Containers Hidden for Tenant Isolation</p>
              <p className="text-xs font-mono text-amber-800 mt-1">
                In production, daemon mode only lists containers labeled{" "}
                <code>driftseek.owner=&lt;your-email&gt;</code>. Use{" "}
                <strong>Inspect JSON Snapshot</strong> mode below for any container on your own host or VM.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
          <form
            onSubmit={handleScan}
            className="bg-white border border-gray-200 rounded-xl p-4 sm:p-6 space-y-5 h-fit min-w-0"
          >
            <h2 className="text-base font-orbitron font-bold text-gray-900 uppercase tracking-wider">
              Scan Configuration
            </h2>

            <div>
              <label
                htmlFor="drift-repo-select"
                className="block text-xs font-mono uppercase text-gray-600 mb-1"
              >
                GitHub Repository
              </label>
              <select
                id="drift-repo-select"
                value={selectedRepoKey}
                onChange={(e) => setSelectedRepoKey(e.target.value)}
                disabled={isLoadingRepos}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-black text-sm font-mono outline-none focus:border-black"
              >
                <option value="">
                  {isLoadingRepos ? "Loading repositories..." : "Select repository..."}
                </option>
                {repos.map((r) => {
                  const key = `${r.owner.login}/${r.name}`;
                  return (
                    <option key={r.id} value={key}>
                      {key}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label
                htmlFor="drift-branch-select"
                className="block text-xs font-mono uppercase text-gray-600 mb-1"
              >
                Official Branch
              </label>
              <div className="flex items-center gap-2 border border-gray-200 rounded-lg px-3 py-2 bg-white min-w-0">
                <GitBranch size={15} className="text-gray-400 shrink-0" />
                <select
                  id="drift-branch-select"
                  value={selectedBranch}
                  onChange={(e) => setSelectedBranch(e.target.value)}
                  disabled={isLoadingBranches || branches.length === 0}
                  className="w-full bg-white text-black text-sm font-mono outline-none"
                >
                  <option value="">
                    {isLoadingBranches ? "Loading branches..." : "Select branch..."}
                  </option>
                  {branches.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="drift-filepath-input"
                className="block text-xs font-mono uppercase text-gray-600 mb-1"
              >
                GitHub Config File
              </label>
              <div className="flex items-center gap-2 border border-gray-200 rounded-lg px-3 py-2 bg-white">
                <FileCode size={15} className="text-gray-400 shrink-0" />
                <input
                  id="drift-filepath-input"
                  type="text"
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  placeholder="Dockerfile"
                  className="w-full bg-white text-black text-sm font-mono outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {["Dockerfile", "docker-compose.yaml", "docker-compose.yml"].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setFilePath(preset)}
                    className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                      filePath === preset
                        ? "bg-black text-white border-black"
                        : "bg-gray-50 text-gray-600 border-gray-200 hover:border-gray-400"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/\.ya?ml$/i.test(filePath) && (
              <div>
                <label
                  htmlFor="drift-service-input"
                  className="block text-xs font-mono uppercase text-gray-600 mb-1"
                >
                  Compose Service Name (optional)
                </label>
                <input
                  id="drift-service-input"
                  type="text"
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="auto-matched by name/image if blank"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-black text-sm font-mono outline-none focus:border-black"
                />
              </div>
            )}

            <div>
              <span className="block text-xs font-mono uppercase text-gray-600 mb-1.5">
                Live Container Source
              </span>
              <div className="grid grid-cols-2 gap-1.5 mb-3">
                <button
                  type="button"
                  onClick={() => setInputMode("snapshot")}
                  className={`py-2 px-2 text-xs font-mono rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer ${
                    inputMode === "snapshot"
                      ? "bg-black text-white border-black"
                      : "bg-gray-50 text-gray-700 border-gray-200 hover:border-gray-400"
                  }`}
                >
                  <FileJson size={13} />
                  Inspect JSON
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode("daemon")}
                  className={`py-2 px-2 text-xs font-mono rounded-lg border flex items-center justify-center gap-1.5 cursor-pointer ${
                    inputMode === "daemon"
                      ? "bg-black text-white border-black"
                      : "bg-gray-50 text-gray-700 border-gray-200 hover:border-gray-400"
                  }`}
                >
                  <Container size={13} />
                  Daemon ({containers.length})
                </button>
              </div>

              {inputMode === "daemon" ? (
                <div>
                  <div className="flex items-center gap-2 border border-gray-200 rounded-lg px-3 py-2 bg-white min-w-0">
                    <Container size={15} className="text-gray-400 shrink-0" />
                    <select
                      id="drift-container-select"
                      value={selectedContainerId}
                      onChange={(e) => setSelectedContainerId(e.target.value)}
                      disabled={containers.length === 0}
                      className="min-w-0 flex-1 w-full bg-white text-black text-sm font-mono outline-none"
                    >
                      <option value="">
                        {containers.length === 0
                          ? dockerAvailable
                            ? "No user-owned containers found"
                            : "Docker daemon unavailable"
                          : "Select container..."}
                      </option>
                      {containers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.image}) [{c.state}]
                        </option>
                      ))}
                    </select>
                  </div>
                  {dockerError && (
                    <p className="text-[11px] font-mono text-amber-700 mt-1.5">{dockerError}</p>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-gray-500">
                      Run: <code>docker inspect &lt;container&gt;</code>
                    </span>
                    <label className="text-[11px] font-mono text-black hover:underline flex items-center gap-1 cursor-pointer">
                      <Upload size={12} />
                      Upload .json
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={handleSnapshotUpload}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <textarea
                    value={inspectJson}
                    onChange={(e) => setInspectJson(e.target.value)}
                    rows={5}
                    placeholder='Paste JSON output from "docker inspect my-container"...'
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-gray-50 text-black text-xs font-mono outline-none focus:border-black"
                  />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2.5 text-xs font-mono text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alertOnDrift}
                  onChange={(e) => setAlertOnDrift(e.target.checked)}
                  className="w-4 h-4 accent-black"
                />
                Send Telegram alert if drift detected
              </label>
              {alertOnDrift && (
                <input
                  type="text"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="Your Telegram Chat ID (from @userinfobot)"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg bg-white text-black text-xs font-mono outline-none focus:border-black"
                />
              )}
            </div>

            <button
              type="submit"
              disabled={
                isScanning ||
                !selectedRepoKey ||
                !selectedBranch ||
                (inputMode === "daemon" ? !selectedContainerId : !inspectJson.trim())
              }
              className="w-full py-3 bg-black text-white text-xs font-mono uppercase tracking-widest rounded-lg hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer flex items-center justify-center gap-2"
            >
              <Search size={14} className={isScanning ? "animate-spin" : ""} />
              {isScanning ? "Comparing Configs..." : "Run Drift Scan"}
            </button>
          </form>

          <div className="lg:col-span-2 min-w-0 bg-white border border-gray-200 rounded-xl p-4 sm:p-6 min-h-[300px] sm:min-h-[420px]">
            <h2 className="text-base font-orbitron font-bold text-gray-900 uppercase tracking-wider mb-4">
              Drift Analysis Report
            </h2>

            {error && (
              <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg text-sm font-mono text-red-700 break-words">
                {error}
              </div>
            )}

            {result?.alertNote && (
              <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs font-mono text-amber-800 break-words">
                {result.alertNote}
              </div>
            )}

            {!result ? (
              <div className="text-center py-12 sm:py-16 px-4 text-gray-400 border-2 border-dashed border-gray-200 rounded-xl">
                <Container className="w-12 h-12 mx-auto mb-3 opacity-50" />
                <p className="text-sm text-gray-600 font-medium">
                  Select a GitHub repository config and container snapshot or owned daemon container to detect drift.
                </p>
                <p className="text-xs font-mono text-gray-400 mt-1">
                  Flags undocumented manual hotfixes in env vars, memory/CPU limits, ports, workdir, and images.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div
                  className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4 ${
                    result.report.status === "IN_SYNC"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-red-50 border-red-200 text-red-900"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {result.report.status === "IN_SYNC" ? (
                      <CheckCircle2 className="text-emerald-600 shrink-0" size={24} />
                    ) : (
                      <AlertTriangle className="text-red-600 shrink-0" size={24} />
                    )}
                    <div className="min-w-0">
                      <p className="font-orbitron font-bold text-base sm:text-lg break-words">
                        {result.report.status === "IN_SYNC"
                          ? "IN SYNC — No Configuration Drift"
                          : `DRIFT DETECTED (${result.report.driftCount} issue${
                              result.report.driftCount === 1 ? "" : "s"
                            })`}
                      </p>
                      <p className="text-xs font-mono opacity-80 break-all">
                        {result.repo}@{result.branch}:{result.filePath} vs container &quot;{result.live.name}&quot; (
                        {result.sourceMode || "daemon"})
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-mono opacity-75 shrink-0">
                    {new Date(result.checkedAt).toLocaleTimeString()}
                  </span>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-lg bg-gray-50 border border-gray-200 text-xs font-mono space-y-1 min-w-0 break-words">
                    <p className="font-bold uppercase text-gray-500 mb-2 break-all">
                      GitHub Spec ({result.gitSpec.sourceType}
                      {result.gitSpec.resolvedServiceName
                        ? `:${result.gitSpec.resolvedServiceName}`
                        : ""}
                      )
                    </p>
                    <p className="break-all">Image: {result.gitSpec.image || "unspecified"}</p>
                    <p>
                      Memory Limit:{" "}
                      {result.gitSpec.memoryLimitMb ? `${result.gitSpec.memoryLimitMb} MB` : "unspecified"}
                    </p>
                    <p>CPU Limit: {result.gitSpec.cpus ?? "unspecified"}</p>
                    <p className="break-all">Ports: {result.gitSpec.ports.join(", ") || "none"}</p>
                    <p>Declared Env Keys: {result.gitSpec.envCount}</p>
                    {result.gitSpec.envFiles && result.gitSpec.envFiles.length > 0 && (
                      <p className="text-gray-500 break-all">Env Files: {result.gitSpec.envFiles.join(", ")}</p>
                    )}
                  </div>
                  <div className="p-4 rounded-lg bg-gray-50 border border-gray-200 text-xs font-mono space-y-1 min-w-0 break-words">
                    <p className="font-bold uppercase text-gray-500 mb-2 break-all">Live Container ({result.live.name})</p>
                    <p className="break-all">Image: {result.live.image || "unspecified"}</p>
                    <p>
                      Memory Limit:{" "}
                      {result.live.memoryLimitMb ? `${result.live.memoryLimitMb} MB` : "unlimited"}
                    </p>
                    <p>CPU Limit: {result.live.cpus ?? "unlimited"}</p>
                    <p className="break-all">Ports: {result.live.ports.join(", ") || "none"}</p>
                    <p>Runtime Env Keys: {result.live.envCount}</p>
                  </div>
                </div>

                {result.report.drifts.length > 0 && (
                  <div className="space-y-3">
                    {result.report.drifts.map((drift, i) => (
                      <div
                        key={`${drift.category}-${drift.key}-${i}`}
                        className="p-4 rounded-lg border border-gray-200 bg-white space-y-2 min-w-0"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-zinc-900 text-white shrink-0">
                              {drift.category}
                            </span>
                            <span className="font-mono font-bold text-sm text-black break-all">{drift.key}</span>
                          </div>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded shrink-0 ${
                              drift.severity === "critical"
                                ? "bg-red-100 text-red-700"
                                : drift.severity === "warning"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-blue-100 text-blue-700"
                            }`}
                          >
                            {drift.driftType.replace(/_/g, " ")}
                          </span>
                        </div>
                        <p className="text-xs text-gray-600 break-words">{drift.message}</p>
                        <div className="grid sm:grid-cols-2 gap-2 text-xs font-mono pt-1">
                          <div className="p-2 rounded bg-gray-50 border border-gray-100 min-w-0 truncate">
                            <span className="text-gray-400">GitHub: </span>
                            <span className="text-gray-900">{drift.expected}</span>
                          </div>
                          <div className="p-2 rounded bg-red-50/50 border border-red-100 min-w-0 truncate">
                            <span className="text-gray-400">Live: </span>
                            <span className="text-red-700">{drift.actual}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
