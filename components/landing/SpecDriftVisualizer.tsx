"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  GitBranch,
  Box,
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  ArrowRight,
  Activity,
} from "lucide-react";

type VisualMode = "synced" | "scanning" | "drift";
type RowKey = "image" | "ports" | "env" | "resources";

interface SpecRow {
  key: RowKey;
  lineNum: string;
  specLabel: string;
  specValue: string;
  runtimeSynced: string;
  runtimeDrift: string;
  driftedInFaultMode: boolean;
  detailTitle: string;
  detailText: string;
  moduleHref: string;
  moduleLabel: string;
}

const SPEC_ROWS: SpecRow[] = [
  {
    key: "image",
    lineNum: "01",
    specLabel: "FROM / IMAGE",
    specValue: "ghcr.io/org/api:v2.4.1",
    runtimeSynced: "ghcr.io/org/api:v2.4.1",
    runtimeDrift: "ghcr.io/org/api:v2.4.1",
    driftedInFaultMode: false,
    detailTitle: "Immutable Image Digest Parity",
    detailText:
      "Cross-checks deployed container image tags & digests against your signed GitHub release manifest.",
    moduleHref: "/drift",
    moduleLabel: "Open Drift Engine",
  },
  {
    key: "ports",
    lineNum: "02",
    specLabel: "EXPOSE / PORTS",
    specValue: "3000:3000/tcp",
    runtimeSynced: "3000:3000/tcp",
    runtimeDrift: "8080:3000/tcp  [!]",
    driftedInFaultMode: true,
    detailTitle: "Port Binding & Ingress Guard",
    detailText:
      "Flags ad-hoc port remappings applied manually via SSH before downstream webhooks or healthchecks silently break.",
    moduleHref: "/drift",
    moduleLabel: "Inspect Port Rules",
  },
  {
    key: "env",
    lineNum: "03",
    specLabel: "ENV NODE_ENV",
    specValue: "production",
    runtimeSynced: "production",
    runtimeDrift: "staging-hotfix  [!]",
    driftedInFaultMode: true,
    detailTitle: "Runtime Environment Drift",
    detailText:
      "Detects unreviewed env variable overrides inside live containers and triggers instant Telegram remediation alerts.",
    moduleHref: "/console",
    moduleLabel: "Open Web Shell",
  },
  {
    key: "resources",
    lineNum: "04",
    specLabel: "MEM / HEALTH",
    specValue: "512M · gRPC :9090",
    runtimeSynced: "512M · 24ms OK",
    runtimeDrift: "256M · 612ms SPIKE",
    driftedInFaultMode: true,
    detailTitle: "Resource Quota & Heartbeat Telemetry",
    detailText:
      "Correlates container memory limits with live gRPC ECG probes and halts A/B canary rollouts on latency surges.",
    moduleHref: "/monitors",
    moduleLabel: "View Live Monitors",
  },
];

const ECG_SYNCED_PATH =
  "M 0 18 L 28 18 L 36 14 L 44 18 L 52 18 L 57 22 L 64 4 L 71 29 L 77 18 L 90 18 L 98 11 L 106 18 L 152 18 L 160 14 L 168 18 L 176 18 L 181 22 L 188 4 L 195 29 L 201 18 L 214 18 L 222 11 L 230 18 L 280 18";

const ECG_DRIFT_PATH =
  "M 0 18 L 18 18 L 24 8 L 30 26 L 38 18 L 46 5 L 54 30 L 62 7 L 70 28 L 80 12 L 90 18 L 128 18 L 136 6 L 144 29 L 152 4 L 160 31 L 168 9 L 176 26 L 188 18 L 218 18 L 226 7 L 234 28 L 244 10 L 254 22 L 280 18";

export default function SpecDriftVisualizer({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  const [mode, setMode] = useState<VisualMode>("drift");
  const [activeRow, setActiveRow] = useState<RowKey>("ports");
  const [scanRowIndex, setScanRowIndex] = useState<number>(0);
  const [isPaused, setIsPaused] = useState(false);
  const [autoCycle, setAutoCycle] = useState(true);

  // Subtle autonomous demo loop so the landing showcase feels alive on first visit
  useEffect(() => {
    if (isPaused || !autoCycle) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const cycleTimer = window.setInterval(() => {
      setMode((prev) => {
        if (prev === "scanning") return "drift";
        if (prev === "drift") return "synced";
        return "scanning";
      });
    }, 4800);

    return () => window.clearInterval(cycleTimer);
  }, [isPaused, autoCycle]);

  // Step-by-step row highlighter when scanning
  useEffect(() => {
    if (isPaused || mode !== "scanning") return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const stepTimer = window.setInterval(() => {
      setScanRowIndex((prev) => (prev + 1) % SPEC_ROWS.length);
    }, 520);

    return () => window.clearInterval(stepTimer);
  }, [isPaused, mode]);

  const handleManualMode = (nextMode: VisualMode) => {
    setAutoCycle(false);
    setMode(nextMode);
  };

  const selectedSpec =
    SPEC_ROWS.find((row) => row.key === activeRow) ?? SPEC_ROWS[0];

  const isDrift = mode === "drift";
  const isScanning = mode === "scanning";
  const driftCount = isDrift
    ? SPEC_ROWS.filter((r) => r.driftedInFaultMode).length
    : 0;

  const ecgStroke = isDrift ? "#ef4444" : isScanning ? "#f59e0b" : "#10b981";
  const ecgPath = isDrift ? ECG_DRIFT_PATH : ECG_SYNCED_PATH;
  const playState = isPaused ? "paused" : "running";

  return (
    <section
      aria-label="Live GitHub Spec versus Docker Runtime Drift Comparison"
      className="animate-hero-fade w-full max-w-7xl mx-auto mt-10 mb-6"
      style={{ animationDelay: "0.52s" }}
    >
      <div className="border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-[10px_10px_0px_0px_rgba(24,24,27,0.16)] overflow-hidden">
        {/* Top Interactive Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-zinc-800 bg-zinc-900/70">
          <div className="flex items-center gap-3">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              {!isPaused && (
                <span
                  className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full opacity-75"
                  style={{ backgroundColor: ecgStroke }}
                />
              )}
              <span
                className="relative inline-flex h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: ecgStroke }}
              />
            </span>
            <span className="font-mono text-[11px] sm:text-xs uppercase tracking-[0.18em] text-zinc-300">
              Spec vs Runtime // Live Drift Diff
            </span>
            <span
              className={`hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 border font-mono text-[10px] uppercase tracking-wider ${
                isDrift
                  ? "border-red-500/40 bg-red-500/15 text-red-300"
                  : isScanning
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
              }`}
            >
              {isDrift
                ? `${driftCount} Drifts Detected`
                : isScanning
                  ? "Scanning Container Parity..."
                  : "100% Spec Parity"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleManualMode("scanning")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                isScanning
                  ? "border-zinc-100 bg-zinc-100 text-zinc-950 font-semibold"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              }`}
            >
              <RefreshCw
                size={11}
                className={isScanning && !isPaused ? "motion-safe:animate-spin" : ""}
                aria-hidden="true"
              />
              <span>Scan Parity</span>
            </button>

            <button
              type="button"
              onClick={() => handleManualMode("drift")}
              className={`px-2.5 py-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                isDrift
                  ? "border-red-400 bg-red-500/20 text-red-200 font-semibold"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              }`}
            >
              Simulate Drift
            </button>

            <button
              type="button"
              onClick={() => handleManualMode("synced")}
              className={`px-2.5 py-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                mode === "synced"
                  ? "border-emerald-400 bg-emerald-500/20 text-emerald-200 font-semibold"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              }`}
            >
              Reconcile Spec
            </button>

            <button
              type="button"
              onClick={() => setIsPaused((prev) => !prev)}
              aria-label={isPaused ? "Play drift simulation" : "Pause drift simulation"}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500 hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {isPaused ? (
                <Play size={11} aria-hidden="true" />
              ) : (
                <Pause size={11} aria-hidden="true" />
              )}
              <span>{isPaused ? "Play" : "Pause"}</span>
            </button>
          </div>
        </div>

        {/* Split Comparison Body */}
        <div className="relative p-4 sm:p-6">
          {/* Column Titles */}
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_76px_1fr] gap-3 mb-3">
            <div className="flex items-center justify-between border border-zinc-800 bg-zinc-900/50 px-3.5 py-2 font-mono text-[11px]">
              <span className="inline-flex items-center gap-2 text-zinc-200 font-semibold">
                <GitBranch size={13} className="text-emerald-400" aria-hidden="true" />
                GITHUB // Dockerfile + compose.yml
              </span>
              <span className="text-zinc-500">main@a94f2c</span>
            </div>

            <div className="hidden lg:flex items-center justify-center font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              DIFF
            </div>

            <div className="flex items-center justify-between border border-zinc-800 bg-zinc-900/50 px-3.5 py-2 font-mono text-[11px]">
              <span className="inline-flex items-center gap-2 text-zinc-200 font-semibold">
                <Box
                  size={13}
                  className={isDrift ? "text-red-400" : "text-emerald-400"}
                  aria-hidden="true"
                />
                DOCKER // inspect api-prod
              </span>
              <span className={isDrift ? "text-red-300" : "text-emerald-400"}>
                {isDrift ? "DRIFTED" : isScanning ? "PROBING" : "UP 14d"}
              </span>
            </div>
          </div>

          {/* Interactive Spec vs Runtime Rows */}
          <div className="relative space-y-2.5 overflow-hidden">
            {isScanning && !isPaused && (
              <div
                aria-hidden="true"
                className="animate-diff-scan pointer-events-none absolute inset-x-0 top-0 h-8 z-20 bg-gradient-to-b from-amber-400/0 via-amber-400/15 to-amber-400/0 border-b border-amber-400/40"
              />
            )}

            {SPEC_ROWS.map((row, idx) => {
              const rowDrifted = isDrift && row.driftedInFaultMode;
              const isHighlighted =
                activeRow === row.key || (isScanning && scanRowIndex === idx);
              const runtimeVal = rowDrifted ? row.runtimeDrift : row.runtimeSynced;

              return (
                <button
                  key={row.key}
                  type="button"
                  onClick={() => setActiveRow(row.key)}
                  onMouseEnter={() => setActiveRow(row.key)}
                  className={`w-full text-left grid grid-cols-1 lg:grid-cols-[1fr_76px_1fr] gap-2 lg:gap-3 items-center p-2.5 sm:px-3.5 sm:py-3 border transition-colors duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                    rowDrifted
                      ? "border-red-500/40 bg-red-950/20 hover:bg-red-950/30"
                      : isHighlighted
                        ? "border-zinc-600 bg-zinc-900/90"
                        : "border-zinc-800/80 bg-zinc-900/35 hover:border-zinc-700 hover:bg-zinc-900/65"
                  }`}
                >
                  {/* Left: Desired GitHub Spec */}
                  <div className="flex items-center justify-between gap-3 font-mono text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-[10px] text-zinc-600">{row.lineNum}</span>
                      <span className="text-zinc-400 shrink-0">{row.specLabel}</span>
                    </div>
                    <code className="text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 truncate">
                      {row.specValue}
                    </code>
                  </div>

                  {/* Center: Animated Parity Indicator */}
                  <div className="flex items-center justify-between lg:justify-center gap-2 font-mono text-[10px]">
                    <span className="lg:hidden text-zinc-500 uppercase">Status:</span>
                    {rowDrifted ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-red-500/50 bg-red-500/15 text-red-300 font-semibold">
                        <AlertTriangle size={11} aria-hidden="true" />
                        DIFF
                      </span>
                    ) : isScanning && scanRowIndex === idx ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-500/50 bg-amber-500/15 text-amber-300">
                        CHK
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
                        <CheckCircle2 size={11} aria-hidden="true" />
                        OK
                      </span>
                    )}
                  </div>

                  {/* Right: Live Docker Container Runtime */}
                  <div className="flex items-center justify-between gap-3 font-mono text-xs">
                    <span className="text-zinc-500 shrink-0">runtime</span>
                    <code
                      className={`px-2 py-0.5 border truncate ${
                        rowDrifted
                          ? "text-red-200 bg-red-500/15 border-red-500/40"
                          : "text-zinc-200 bg-zinc-800/70 border-zinc-700"
                      }`}
                    >
                      {runtimeVal}
                    </code>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Telemetry ECG Strip & Selected Row Inspector */}
        <div className="border-t border-zinc-800 bg-zinc-900/50 px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          {/* Active Line Inspection */}
          <div className="space-y-1 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 border border-zinc-700 text-zinc-300">
                RULE.{selectedSpec.lineNum}
              </span>
              <h3 className="font-orbitron text-sm font-bold uppercase tracking-wider text-zinc-100">
                {selectedSpec.detailTitle}
              </h3>
            </div>
            <p className="font-sans text-xs sm:text-sm text-zinc-400">
              {selectedSpec.detailText}
            </p>
          </div>

          {/* Inline Live SVG Heartbeat + CTA */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 shrink-0">
            <div className="flex items-center gap-3 border border-zinc-800 bg-zinc-950 px-3 py-2">
              <div className="flex flex-col">
                <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-zinc-500">
                  <Activity size={10} style={{ color: ecgStroke }} aria-hidden="true" />
                  gRPC Heartbeat
                </span>
                <span
                  className="font-mono text-xs font-semibold"
                  style={{ color: ecgStroke }}
                >
                  {isDrift ? "612ms · ALERT" : isScanning ? "34ms · PROBE" : "24ms · NOMINAL"}
                </span>
              </div>

              <svg
                viewBox="0 0 280 34"
                className="w-32 sm:w-40 h-8 overflow-visible"
                aria-hidden="true"
              >
                <path
                  d={ecgPath}
                  fill="none"
                  stroke={ecgStroke}
                  strokeWidth="1.8"
                  strokeOpacity="0.32"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={ecgPath}
                  fill="none"
                  stroke={ecgStroke}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray="24 40"
                  className={isDrift ? "animate-svg-flow-fast" : "animate-svg-flow"}
                  style={{ animationPlayState: playState }}
                />
              </svg>
            </div>

            <Link
              href={isAuthenticated ? selectedSpec.moduleHref : "#architecture"}
              className="group inline-flex items-center gap-2 border border-zinc-700 bg-zinc-900 px-4 py-2.5 font-orbitron text-[11px] uppercase tracking-widest text-zinc-100 hover:border-zinc-200 hover:bg-zinc-100 hover:text-zinc-950 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <span>{selectedSpec.moduleLabel}</span>
              <ArrowRight
                size={13}
                className="transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
