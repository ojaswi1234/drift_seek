"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import anime from "animejs";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
  type ChartOptions,
} from "chart.js";
import { Line } from "react-chartjs-2";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend
);

export interface SparklinePoint {
  timestamp: string;
  latencyMs: number;
  ttfbMs?: number;
  status: "up" | "down";
  mode?: string;
}

export interface FullTelemetryPoint {
  timestamp: string;
  latencyMs: number;
  ttfbMs: number;
  resolveMs: number;
  connectMs: number;
  tlsMs: number;
  transferMs: number;
  httpStatusCode: number;
  status: "up" | "down";
  mode: string;
  source: string;
  cacheStatus: string;
}

type SparkHealthState = "healthy" | "degraded" | "down";

interface WaveParams {
  amp: number;
  harmonicAmp: number;
  cycles: number;
  speed: number; // radians per 16ms frame
  centerY: number;
}

const STATE_WAVE_PARAMS: Record<SparkHealthState, WaveParams> = {
  healthy: {
    amp: 7.5,
    harmonicAmp: 1.8,
    cycles: Math.PI * 4.5,
    speed: 0.065,
    centerY: 20,
  },
  degraded: {
    amp: 13.5,
    harmonicAmp: 4.0,
    cycles: Math.PI * 7.5,
    speed: 0.135,
    centerY: 19,
  },
  down: {
    amp: 1.2,
    harmonicAmp: 0.6,
    cycles: Math.PI * 6,
    speed: 0.04,
    centerY: 28,
  },
};

function resolveAnime(): typeof anime {
  if (typeof anime === "function") return anime;
  const wrapped = anime as unknown as { default?: typeof anime };
  return wrapped?.default || anime;
}

function buildFlowingWavePaths(
  width: number,
  height: number,
  phase: number,
  params: WaveParams,
  isDown: boolean
): { lineD: string; areaD: string; lastX: number; lastY: number } {
  const numPts = 36;
  const xStart = 2;
  const xEnd = width - 6;
  const spanX = xEnd - xStart;

  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < numPts; i++) {
    const t = i / (numPts - 1);
    const x = xStart + t * spanX;
    let offsetY = 0;

    if (isDown) {
      // Flatline with sharp periodic fault blips traveling cleanly
      const faultPos = ((t * 2 + phase / (Math.PI * 2)) % 1 + 1) % 1;
      const blip = faultPos > 0.45 && faultPos < 0.55 ? -9 * Math.sin(((faultPos - 0.45) / 0.1) * Math.PI) : 0;
      offsetY = blip + Math.sin(t * params.cycles - phase) * params.amp;
    } else {
      const wave1 = Math.sin(t * params.cycles - phase) * params.amp;
      const wave2 = Math.cos(t * params.cycles * 0.6 + phase * 1.4) * params.harmonicAmp;
      // Subtle bell taper at the far left edge, flowing cleanly into the live right beacon
      const edgeScale = 0.55 + 0.45 * Math.sin(t * Math.PI * 0.85 + 0.25);
      offsetY = (wave1 + wave2) * edgeScale;
    }

    const y = Math.min(height - 3, Math.max(3, params.centerY + offsetY));
    pts.push({ x, y });
  }

  let lineD = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    const midX = ((curr.x + next.x) / 2).toFixed(1);
    const midY = ((curr.y + next.y) / 2).toFixed(1);
    lineD += ` Q ${curr.x.toFixed(1)},${curr.y.toFixed(1)} ${midX},${midY}`;
  }
  const last = pts[pts.length - 1];
  lineD += ` L ${last.x.toFixed(1)},${last.y.toFixed(1)}`;

  const areaD = `${lineD} L ${last.x.toFixed(1)},${height} L ${pts[0].x.toFixed(1)},${height} Z`;
  return { lineD, areaD, lastX: last.x, lastY: last.y };
}

export function MonitorSparkline({
  samples,
  isError = false,
  latency,
  status,
}: {
  samples?: SparklinePoint[];
  isError?: boolean;
  latency?: number;
  status?: string;
}) {
  const safeId = React.useId().replace(/:/g, "");
  const points = useMemo(() => (Array.isArray(samples) ? samples.slice(-15) : []), [samples]);

  const wavePathRef = useRef<SVGPathElement | null>(null);
  const areaPathRef = useRef<SVGPathElement | null>(null);
  const rayGradRef = useRef<SVGLinearGradientElement | null>(null);
  const beaconDotRef = useRef<SVGCircleElement | null>(null);
  const beaconRingRef = useRef<SVGCircleElement | null>(null);

  const width = 160;
  const height = 40;

  const latest = points[points.length - 1];
  const effectiveLatency =
    typeof latency === "number" && Number.isFinite(latency)
      ? latency
      : latest?.latencyMs ?? 0;

  const healthState: SparkHealthState = useMemo(() => {
    if (
      isError ||
      status === "offline" ||
      status === "error" ||
      status === "down" ||
      latest?.status === "down"
    ) {
      return "down";
    }
    const upLatencies = points
      .filter((p) => p.status !== "down" && Number.isFinite(p.latencyMs))
      .map((p) => p.latencyMs)
      .sort((a, b) => a - b);
    const median =
      upLatencies.length >= 3
        ? upLatencies[Math.floor(upLatencies.length / 2)]
        : 0;

    const isLatencySpike =
      effectiveLatency > 500 ||
      latest?.mode === "surge" ||
      (median > 20 && effectiveLatency > median * 2.2 && effectiveLatency > 200);

    return isLatencySpike ? "degraded" : "healthy";
  }, [isError, status, latest?.status, latest?.mode, effectiveLatency, points]);

  // Persistent animation state refs so telemetry updates smoothly morph wave without resetting phase
  const phaseRef = useRef(0);
  const currentParamsRef = useRef<WaveParams>({ ...STATE_WAVE_PARAMS.healthy });
  const healthStateRef = useRef<SparkHealthState>(healthState);

  const initialPaths = useMemo(
    () =>
      buildFlowingWavePaths(
        width,
        height,
        0,
        STATE_WAVE_PARAMS[healthState],
        healthState === "down"
      ),
    [healthState]
  );

  // Morph wave shape parameters seamlessly using anime.js whenever healthState changes
  useEffect(() => {
    healthStateRef.current = healthState;
    const animeFn = resolveAnime();
    const paramsObj = currentParamsRef.current;
    const target = STATE_WAVE_PARAMS[healthState];
    animeFn.remove(paramsObj);
    const morphAnim = animeFn({
      targets: paramsObj,
      amp: target.amp,
      harmonicAmp: target.harmonicAmp,
      cycles: target.cycles,
      speed: target.speed,
      centerY: target.centerY,
      duration: 600,
      easing: "easeOutCubic",
    });

    const ringEl = beaconRingRef.current;
    const waveEl = wavePathRef.current;
    const extraAnims: anime.AnimeInstance[] = [];

    if (ringEl) {
      animeFn.remove(ringEl);
      extraAnims.push(
        animeFn({
          targets: ringEl,
          r: healthState === "down" ? [2.8, 8.5] : healthState === "degraded" ? [2.6, 7.2] : [2.4, 5.8],
          opacity: healthState === "down" ? [0.95, 0] : [0.8, 0],
          duration: healthState === "down" ? 650 : healthState === "degraded" ? 900 : 1800,
          easing: "easeOutExpo",
          loop: true,
        })
      );
    }

    if (waveEl) {
      animeFn.remove(waveEl);
      if (healthState === "down") {
        extraAnims.push(
          animeFn({
            targets: waveEl,
            opacity: [1, 0.35, 1],
            duration: 650,
            easing: "easeInOutQuad",
            loop: true,
          })
        );
      } else {
        waveEl.style.opacity = "1";
      }
    }

    return () => {
      morphAnim.pause();
      for (const a of extraAnims) a.pause();
      animeFn.remove([paramsObj, ringEl, waveEl].filter(Boolean));
    };
  }, [healthState]);

  // Always-running continuous anime.js loop flowing like water/ray independently of ping interval
  useEffect(() => {
    const waveEl = wavePathRef.current;
    if (!waveEl) return;

    const animeFn = resolveAnime();
    const driver = { tick: 0 };

    const loopAnim = animeFn({
      targets: driver,
      tick: 1,
      duration: 1000,
      easing: "linear",
      loop: true,
      update: () => {
        const w = wavePathRef.current;
        if (!w) return;
        const params = currentParamsRef.current;
        phaseRef.current = (phaseRef.current + params.speed) % (Math.PI * 200);

        const next = buildFlowingWavePaths(
          width,
          height,
          phaseRef.current,
          params,
          healthStateRef.current === "down"
        );
        w.setAttribute("d", next.lineD);
        if (areaPathRef.current) areaPathRef.current.setAttribute("d", next.areaD);
        if (beaconDotRef.current) {
          beaconDotRef.current.setAttribute("cx", next.lastX.toFixed(1));
          beaconDotRef.current.setAttribute("cy", next.lastY.toFixed(1));
        }
        if (beaconRingRef.current) {
          beaconRingRef.current.setAttribute("cx", next.lastX.toFixed(1));
          beaconRingRef.current.setAttribute("cy", next.lastY.toFixed(1));
        }
        if (rayGradRef.current) {
          const sweep = ((phaseRef.current * 14) % 160) - 50;
          rayGradRef.current.setAttribute("x1", `${sweep.toFixed(0)}%`);
          rayGradRef.current.setAttribute("x2", `${(sweep + 75).toFixed(0)}%`);
        }
      },
    });

    return () => {
      loopAnim.pause();
      animeFn.remove(driver);
    };
  }, []);

  const theme =
    healthState === "down"
      ? {
          stroke: "#dc2626",
          crest: "#fca5a5",
          boxClass: "bg-red-50/75 border-red-200",
          badgeClass: "bg-red-100 text-red-700",
          badgeText: "DOWN",
        }
      : healthState === "degraded"
        ? {
            stroke: "#ea580c",
            crest: "#fde047",
            boxClass: "bg-amber-50/75 border-amber-200",
            badgeClass: "bg-amber-100 text-amber-800",
            badgeText: "SPIKE",
          }
        : {
            stroke: "#10b981",
            crest: "#a7f3d0",
            boxClass: "bg-emerald-50/35 border-emerald-100",
            badgeClass: "bg-emerald-100/80 text-emerald-700",
            badgeText: "LIVE",
          };

  return (
    <div
      className={`flex items-center justify-between gap-2 border rounded px-2 py-1.5 transition-colors duration-300 ${theme.boxClass}`}
      title={
        points.length > 0
          ? `State: ${theme.badgeText} • Last ${points.length} checks • Latest: ${effectiveLatency}ms`
          : `State: ${theme.badgeText} • Continuous telemetry ray`
      }
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-10 overflow-hidden"
        aria-label="Live monitor flowing wave sparkline"
      >
        <defs>
          <linearGradient id={`area-${safeId}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={theme.stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={theme.stroke} stopOpacity="0.02" />
          </linearGradient>
          <linearGradient ref={rayGradRef} id={`ray-${safeId}`} x1="0%" y1="0%" x2="75%" y2="0%">
            <stop offset="0%" stopColor={theme.stroke} />
            <stop offset="50%" stopColor={theme.crest} />
            <stop offset="100%" stopColor={theme.stroke} />
          </linearGradient>
        </defs>
        <path ref={areaPathRef} d={initialPaths.areaD} fill={`url(#area-${safeId})`} />
        <path
          ref={wavePathRef}
          d={initialPaths.lineD}
          fill="none"
          stroke={healthState === "down" ? theme.stroke : `url(#ray-${safeId})`}
          strokeWidth={healthState === "degraded" ? "2.4" : "2.1"}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={healthState === "down" ? "6 4" : undefined}
        />
        <circle
          ref={beaconRingRef}
          cx={initialPaths.lastX}
          cy={initialPaths.lastY}
          r={2.8}
          fill={theme.stroke}
          opacity="0.75"
        />
        <circle
          ref={beaconDotRef}
          cx={initialPaths.lastX}
          cy={initialPaths.lastY}
          r={2.6}
          fill={theme.stroke}
        />
      </svg>
      <div className="flex flex-col items-end shrink-0 leading-tight">
        <span className={`px-1.5 py-0.5 text-[8px] font-mono font-bold uppercase rounded ${theme.badgeClass}`}>
          {theme.badgeText}
        </span>
        <span className="text-[9px] font-mono text-gray-500 tabular-nums mt-0.5">
          {effectiveLatency > 0 ? `${effectiveLatency}ms` : `${points.length}pt`}
        </span>
      </div>
    </div>
  );
}

export function MonitorTelemetryChart({
  series,
  p95Ms,
  source,
}: {
  series: FullTelemetryPoint[];
  p95Ms: number;
  source: string;
}) {
  const [viewMode, setViewMode] = useState<"latency" | "phases">("latency");

  const labels = useMemo(
    () =>
      series.map((s) => {
        const d = new Date(s.timestamp);
        if (Number.isNaN(d.getTime())) return s.timestamp;
        return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      }),
    [series]
  );

  const latencyData = useMemo(() => {
    const pointColors = series.map((s) =>
      s.status === "down" ? "#dc2626" : s.mode === "surge" ? "#d97706" : "#059669"
    );
    const pointRadii = series.map((s) => (s.status === "down" ? 5 : 2.5));

    return {
      labels,
      datasets: [
        {
          label: "Total Latency (ms)",
          data: series.map((s) => s.latencyMs),
          borderColor: "#111827",
          backgroundColor: "rgba(16, 185, 129, 0.12)",
          fill: true,
          tension: 0.25,
          borderWidth: 2,
          pointBackgroundColor: pointColors,
          pointBorderColor: pointColors,
          pointRadius: pointRadii,
          pointHoverRadius: 6,
        },
        {
          label: "Server TTFB (ms)",
          data: series.map((s) => s.ttfbMs),
          borderColor: "#2563eb",
          backgroundColor: "transparent",
          borderDash: [5, 4],
          tension: 0.25,
          borderWidth: 1.75,
          pointRadius: 1.5,
        },
        ...(p95Ms > 0
          ? [
              {
                label: `P95 Threshold (${p95Ms}ms)`,
                data: series.map(() => p95Ms),
                borderColor: "rgba(234, 88, 12, 0.65)",
                borderDash: [2, 4],
                borderWidth: 1.25,
                pointRadius: 0,
                fill: false,
              },
            ]
          : []),
      ],
    };
  }, [labels, series, p95Ms]);

  const phasesData = useMemo(
    () => ({
      labels,
      datasets: [
        {
          label: "DNS Resolve (ms)",
          data: series.map((s) => s.resolveMs),
          borderColor: "#8b5cf6",
          tension: 0.25,
          borderWidth: 1.5,
          pointRadius: 1.5,
        },
        {
          label: "TCP Connect (ms)",
          data: series.map((s) => s.connectMs),
          borderColor: "#0ea5e9",
          tension: 0.25,
          borderWidth: 1.5,
          pointRadius: 1.5,
        },
        {
          label: "TLS Handshake (ms)",
          data: series.map((s) => s.tlsMs),
          borderColor: "#f59e0b",
          tension: 0.25,
          borderWidth: 1.5,
          pointRadius: 1.5,
        },
        {
          label: "TTFB Processing (ms)",
          data: series.map((s) => s.ttfbMs),
          borderColor: "#2563eb",
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 2,
        },
        {
          label: "Transfer (ms)",
          data: series.map((s) => s.transferMs),
          borderColor: "#10b981",
          tension: 0.25,
          borderWidth: 1.5,
          pointRadius: 1.5,
        },
      ],
    }),
    [labels, series]
  );

  const options: ChartOptions<"line"> = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      scales: {
        x: {
          ticks: {
            maxTicksLimit: 8,
            font: { size: 10, family: "monospace" },
            color: "#6b7280",
          },
          grid: { display: false },
        },
        y: {
          beginAtZero: true,
          title: {
            display: true,
            text: "Milliseconds (ms)",
            font: { size: 10, family: "monospace" },
            color: "#6b7280",
          },
          ticks: {
            font: { size: 10, family: "monospace" },
            color: "#6b7280",
          },
          grid: { color: "rgba(229, 231, 235, 0.7)" },
        },
      },
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            boxWidth: 12,
            font: { size: 11, family: "monospace" },
          },
        },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const idx = items?.[0]?.dataIndex;
              if (idx === undefined || !series[idx]) return [];
              const s = series[idx];
              return [
                `Status: ${s.status.toUpperCase()}${s.httpStatusCode ? ` (${s.httpStatusCode})` : ""}`,
                `Mode: ${s.mode} • Cache: ${s.cacheStatus} • Source: ${s.source}`,
              ];
            },
          },
        },
      },
    }),
    [series]
  );

  if (series.length === 0) {
    return (
      <div className="h-64 flex flex-col items-center justify-center text-center border-2 border-dashed border-gray-200 rounded-xl text-gray-500 p-6">
        <p className="text-sm font-medium text-gray-700">No historical probe points recorded yet</p>
        <p className="text-xs font-mono text-gray-400 mt-1">
          Click &quot;Ping Now&quot; above or wait for the next Watchtower cycle to plot live data.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-mono">
          <button
            type="button"
            onClick={() => setViewMode("latency")}
            className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
              viewMode === "latency" ? "bg-black text-white" : "text-gray-600 hover:text-black"
            }`}
          >
            Latency &amp; TTFB
          </button>
          <button
            type="button"
            onClick={() => setViewMode("phases")}
            className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
              viewMode === "phases" ? "bg-black text-white" : "text-gray-600 hover:text-black"
            }`}
          >
            Blackbox Phases
          </button>
        </div>
        <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-gray-100 text-gray-600">
          Feed: {source}
        </span>
      </div>

      <div className="h-[290px] bg-white border border-gray-200 rounded-xl p-3">
        <Line data={viewMode === "latency" ? latencyData : phasesData} options={options} />
      </div>
    </div>
  );
}
