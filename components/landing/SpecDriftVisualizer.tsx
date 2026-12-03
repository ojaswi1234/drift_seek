"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import anime from "animejs";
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
    specLabel: "Image Tag",
    specValue: "org/api:v2.4.1",
    runtimeSynced: "org/api:v2.4.1",
    runtimeDrift: "org/api:v2.4.1",
    driftedInFaultMode: false,
    detailTitle: "Image Version Match",
    detailText:
      "Verifies the live container is running the exact Docker build committed to GitHub.",
    moduleHref: "/drift",
    moduleLabel: "Open Drift Check",
  },
  {
    key: "ports",
    lineNum: "02",
    specLabel: "Exposed Port",
    specValue: "3000:3000",
    runtimeSynced: "3000:3000",
    runtimeDrift: "8080:3000 (Changed)",
    driftedInFaultMode: true,
    detailTitle: "Server Port Drift",
    detailText:
      "Catches manual port edits on the server before traffic routing or health checks break.",
    moduleHref: "/drift",
    moduleLabel: "Open Drift Check",
  },
  {
    key: "env",
    lineNum: "03",
    specLabel: "ENV Mode",
    specValue: "NODE_ENV=production",
    runtimeSynced: "NODE_ENV=production",
    runtimeDrift: "NODE_ENV=staging",
    driftedInFaultMode: true,
    detailTitle: "Env Variable Mismatch",
    detailText:
      "Detects unapproved environment variable overrides inside live containers and triggers alerts.",
    moduleHref: "/console",
    moduleLabel: "Open Web Shell",
  },
  {
    key: "resources",
    lineNum: "04",
    specLabel: "RAM & Health",
    specValue: "512MB · :9090",
    runtimeSynced: "512MB · 24ms OK",
    runtimeDrift: "256MB · 612ms SLOW",
    driftedInFaultMode: true,
    detailTitle: "Memory & Latency Health",
    detailText:
      "Tracks container RAM limits alongside live server response speed and pauses slow rollouts.",
    moduleHref: "/monitors",
    moduleLabel: "Open Monitors",
  },
];

interface HeartbeatParams {
  ecgWeight: number;
  scanWeight: number;
  driftWeight: number;
  beatDensity: number;
  speed: number;
  noiseAmp: number;
}

const ECG_MODE_PARAMS: Record<VisualMode, HeartbeatParams> = {
  synced: {
    ecgWeight: 1,
    scanWeight: 0,
    driftWeight: 0,
    beatDensity: 2.0,
    speed: 0.0045,
    noiseAmp: 0,
  },
  scanning: {
    ecgWeight: 0,
    scanWeight: 1,
    driftWeight: 0,
    beatDensity: 2.6,
    speed: 0.007,
    noiseAmp: 0,
  },
  drift: {
    ecgWeight: 0,
    scanWeight: 0,
    driftWeight: 1,
    beatDensity: 2.8,
    speed: 0.01,
    noiseAmp: 0.5,
  },
};

function resolveAnime(): typeof anime {
  if (typeof anime === "function") return anime;
  const wrapped = anime as unknown as { default?: typeof anime };
  return wrapped?.default || anime;
}

// Healthy P-QRS-T heartbeat pulse
function evalPQRST(u: number): number {
  const g = (center: number, width: number, height: number) => {
    const d = (u - center) / width;
    return height * Math.exp(-(d * d));
  };
  return (
    g(0.18, 0.032, -2.0) +
    g(0.28, 0.012, 3.2) +
    g(0.32, 0.015, -13.5) +
    g(0.36, 0.013, 4.8) +
    g(0.54, 0.048, -3.0)
  );
}

// Scanning digital probe step pulse
function evalScanPulse(u: number): number {
  const stepRise = 0.5 * (1 + Math.tanh((u - 0.18) * 42));
  const stepFall = 0.5 * (1 + Math.tanh((u - 0.36) * 42));
  const echo = -3.2 * Math.exp(-Math.pow((u - 0.52) / 0.055, 2));
  return -9.5 * (stepRise - stepFall) + echo;
}

// Drift mismatch irregular double-spike anomaly wave
function evalAnomalySpike(u: number): number {
  const g = (center: number, width: number, height: number) => {
    const d = (u - center) / width;
    return height * Math.exp(-(d * d));
  };
  return (
    g(0.18, 0.02, -13.0) +
    g(0.28, 0.022, 9.5) +
    g(0.39, 0.02, -11.5) +
    g(0.51, 0.026, 6.5) +
    g(0.68, 0.04, -3.5)
  );
}

function buildLandingEcgPath(
  width: number,
  height: number,
  phaseCycles: number,
  params: HeartbeatParams
): { lineD: string; lastX: number; lastY: number } {
  const numPts = 84;
  const xStart = 2;
  const xEnd = width - 6;
  const spanX = xEnd - xStart;
  const centerY = height * 0.56;

  let lineD = "";
  let lastX = xEnd;
  let lastY = centerY;

  for (let i = 0; i < numPts; i++) {
    const t = i / (numPts - 1);
    const x = xStart + t * spanX;
    const rawPhase = t * params.beatDensity + phaseCycles;
    const u = ((rawPhase % 1) + 1) % 1;

    const patternOffset =
      evalPQRST(u) * params.ecgWeight +
      evalScanPulse(u) * params.scanWeight +
      evalAnomalySpike(u) * params.driftWeight;

    const jitter =
      params.noiseAmp > 0
        ? (Math.sin(t * 40 + phaseCycles * 18) + Math.cos(t * 62 - phaseCycles * 14)) *
          0.5 *
          params.noiseAmp
        : 0;
    const y = Math.min(height - 3, Math.max(3, centerY + patternOffset + jitter));
    lineD += `${i === 0 ? "M" : " L"} ${x.toFixed(1)},${y.toFixed(1)}`;
    lastX = x;
    lastY = y;
  }

  return { lineD, lastX, lastY };
}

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

  const ecgWidth = 176;
  const ecgHeight = 34;
  const ecgPathRef = useRef<SVGPathElement | null>(null);
  const ecgDotRef = useRef<SVGCircleElement | null>(null);
  const ecgPhaseRef = useRef(0);
  const ecgParamsRef = useRef<HeartbeatParams>({ ...ECG_MODE_PARAMS.drift });

  const initialEcg = useMemo(
    () => buildLandingEcgPath(ecgWidth, ecgHeight, 0, ECG_MODE_PARAMS.drift),
    []
  );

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

  // Smoothly morph heartbeat cadence/amplitude when scenario changes
  useEffect(() => {
    const animeFn = resolveAnime();
    const target = ECG_MODE_PARAMS[mode];
    const paramsObj = ecgParamsRef.current;

    if (ecgPathRef.current) ecgPathRef.current.setAttribute("stroke", ecgStroke);
    if (ecgDotRef.current) ecgDotRef.current.setAttribute("fill", ecgStroke);

    const morphAnim = animeFn({
      targets: paramsObj,
      ecgWeight: target.ecgWeight,
      scanWeight: target.scanWeight,
      driftWeight: target.driftWeight,
      beatDensity: target.beatDensity,
      speed: target.speed,
      noiseAmp: target.noiseAmp,
      duration: 300,
      easing: "easeOutCubic",
    });

    return () => {
      morphAnim.pause();
      animeFn.remove(paramsObj);
    };
  }, [mode, ecgStroke]);

  // Continuous 60fps scrolling ECG heartbeat wave (paused when user pauses or tab hidden)
  useEffect(() => {
    if (isPaused) return;
    const animeFn = resolveAnime();
    const driver = { tick: 0 };

    const loopAnim = animeFn({
      targets: driver,
      tick: 1,
      duration: 1000,
      easing: "linear",
      loop: true,
      update: () => {
        if (document.hidden) return;
        const pathEl = ecgPathRef.current;
        if (!pathEl) return;

        const params = ecgParamsRef.current;
        ecgPhaseRef.current = (ecgPhaseRef.current + params.speed) % 1000;
        const next = buildLandingEcgPath(
          ecgWidth,
          ecgHeight,
          ecgPhaseRef.current,
          params
        );
        pathEl.setAttribute("d", next.lineD);
        if (ecgDotRef.current) {
          ecgDotRef.current.setAttribute("cx", next.lastX.toFixed(1));
          ecgDotRef.current.setAttribute("cy", next.lastY.toFixed(1));
        }
      },
    });

    return () => {
      loopAnim.pause();
      animeFn.remove(driver);
    };
  }, [isPaused]);

  return (
    <section
      aria-label="Live GitHub Spec versus Docker Runtime Drift Comparison"
      className="animate-hero-fade w-full max-w-7xl mx-auto mt-10 mb-6"
      style={{ animationDelay: "0.52s" }}
    >
      <div className="border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-[10px_10px_0px_0px_rgba(24,24,27,0.16)] overflow-hidden">
        {/* Top Interactive Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 sm:px-6 py-3 sm:py-3.5 border-b border-zinc-800 bg-zinc-900/70">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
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
            <span className="font-mono text-[10px] sm:text-xs uppercase tracking-[0.12em] sm:tracking-[0.18em] text-zinc-300">
              GitHub Config vs Live Container
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 border font-mono text-[10px] uppercase tracking-wider ${
                isDrift
                  ? "border-red-500/40 bg-red-500/15 text-red-300"
                  : isScanning
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
              }`}
            >
              {isDrift
                ? `${driftCount} Mismatches Found`
                : isScanning
                  ? "Checking Config..."
                  : "All Matched"}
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
              <span>Scan Now</span>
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
              Sync Back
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
        <div className="relative p-3 sm:p-6">
          {/* Column Titles */}
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] gap-2 sm:gap-3 mb-3">
            <div className="flex items-center justify-between gap-2 min-w-0 border border-zinc-800 bg-zinc-900/50 px-3 py-2 font-mono text-[11px]">
              <span className="inline-flex items-center gap-2 text-zinc-200 font-semibold min-w-0 truncate">
                <GitBranch size={13} className="text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="truncate">GitHub Dockerfile (Expected)</span>
              </span>
              <span className="text-zinc-500 shrink-0">main</span>
            </div>

            <div className="hidden lg:flex items-center justify-center font-mono text-[10px] uppercase tracking-widest text-zinc-500">
              CHECK
            </div>

            <div className="flex items-center justify-between gap-2 min-w-0 border border-zinc-800 bg-zinc-900/50 px-3 py-2 font-mono text-[11px]">
              <span className="inline-flex items-center gap-2 text-zinc-200 font-semibold min-w-0 truncate">
                <Box
                  size={13}
                  className={`${isDrift ? "text-red-400" : "text-emerald-400"} shrink-0`}
                  aria-hidden="true"
                />
                <span className="truncate">Running Container (Actual)</span>
              </span>
              <span className={`${isDrift ? "text-red-300" : "text-emerald-400"} shrink-0`}>
                {isDrift ? "MISMATCH" : isScanning ? "SCANNING" : "MATCHED"}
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
                  className={`w-full text-left grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_76px_minmax(0,1fr)] gap-2 lg:gap-3 items-center p-2.5 sm:px-3.5 sm:py-3 border transition-colors duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                    rowDrifted
                      ? "border-red-500/40 bg-red-950/20 hover:bg-red-950/30"
                      : isHighlighted
                        ? "border-zinc-600 bg-zinc-900/90"
                        : "border-zinc-800/80 bg-zinc-900/35 hover:border-zinc-700 hover:bg-zinc-900/65"
                  }`}
                >
                  {/* Left: Desired GitHub Spec */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 font-mono text-[11px] sm:text-xs min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[10px] text-zinc-600 shrink-0">{row.lineNum}</span>
                      <span className="text-zinc-400 shrink-0">{row.specLabel}</span>
                    </div>
                    <code className="text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 break-all sm:break-normal max-w-full">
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
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 font-mono text-[11px] sm:text-xs min-w-0">
                    <span className="text-zinc-500 shrink-0">running</span>
                    <code
                      className={`px-2 py-0.5 border break-all sm:break-normal max-w-full ${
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
        <div className="border-t border-zinc-800 bg-zinc-900/50 px-3 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-5">
          {/* Active Line Inspection */}
          <div className="space-y-1 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 border border-zinc-700 text-zinc-300">
                CHECK.{selectedSpec.lineNum}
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
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4 min-w-0 w-full lg:w-auto">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 border border-zinc-800 bg-zinc-950 px-3 py-2 min-w-0 flex-1 sm:flex-initial">
              <div className="flex flex-col min-w-0">
                <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-zinc-500">
                  <Activity size={10} style={{ color: ecgStroke }} aria-hidden="true" />
                  Live Health Ping
                </span>
                <span
                  className="font-mono text-xs font-semibold whitespace-nowrap"
                  style={{ color: ecgStroke }}
                >
                  {isDrift ? "612ms · SLOW" : isScanning ? "34ms · CHECK" : "24ms · HEALTHY"}
                </span>
              </div>

              <svg
                viewBox={`0 0 ${ecgWidth} ${ecgHeight}`}
                className="w-28 sm:w-44 h-8 overflow-visible shrink-0"
                aria-hidden="true"
              >
                <line
                  x1="2"
                  y1={ecgHeight * 0.56}
                  x2={ecgWidth - 6}
                  y2={ecgHeight * 0.56}
                  stroke="#27272a"
                  strokeWidth="1"
                  strokeDasharray="2 3"
                />
                <path
                  ref={ecgPathRef}
                  d={initialEcg.lineD}
                  fill="none"
                  stroke={ecgStroke}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  ref={ecgDotRef}
                  cx={initialEcg.lastX}
                  cy={initialEcg.lastY}
                  r="2.6"
                  fill={ecgStroke}
                />
              </svg>
            </div>

            <Link
              href={isAuthenticated ? selectedSpec.moduleHref : "/"}
              onClick={(e) => {
                if (!isAuthenticated) {
                  e.preventDefault();
                  document
                    .getElementById("architecture")
                    ?.scrollIntoView({ behavior: "smooth" });
                }
              }}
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
