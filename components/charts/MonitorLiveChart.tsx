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

type SparkHealthState = "healthy" | "degraded" | "down" | "pending";

function buildSmoothWavePaths(
  sampleNorms: number[],
  width: number,
  height: number,
  padY: number,
  phase: number,
  healthState: SparkHealthState
): { lineD: string; areaD: string; lastX: number; lastY: number } {
  const numPts = 28;
  const xStart = 3;
  const xEnd = width - 4;
  const spanX = xEnd - xStart;
  const usableH = height - padY * 2;

  const waveAmp =
    healthState === "down"
      ? 0.9
      : healthState === "degraded"
        ? 3.8
        : healthState === "pending"
          ? 2.2
          : 2.0;
  const harmonicAmp = healthState === "degraded" ? 1.5 : 0.4;
  const cycles = healthState === "degraded" ? Math.PI * 4.2 : Math.PI * 2.6;

  const sampleAt = (t: number): number => {
    if (sampleNorms.length === 0) return 0.35;
    if (sampleNorms.length === 1) return sampleNorms[0];
    const scaled = t * (sampleNorms.length - 1);
    const i0 = Math.floor(scaled);
    const i1 = Math.min(sampleNorms.length - 1, i0 + 1);
    const frac = scaled - i0;
    return sampleNorms[i0] * (1 - frac) + sampleNorms[i1] * frac;
  };

  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < numPts; i++) {
    const t = i / (numPts - 1);
    const x = xStart + t * spanX;
    // Invert vertical axis (higher latency sits higher in sparkline); clamp cleanly inside bounds
    const baseY =
      healthState === "down"
        ? height - padY - 3
        : height - padY - sampleAt(t) * (usableH * 0.78);
    // Flowing wave travels forward (left-to-right via (t * cycles - phase)) like water/ray
    const primary = Math.sin(t * cycles - phase) * waveAmp;
    const secondary = Math.cos(t * cycles * 1.7 + phase * 2) * harmonicAmp;
    // Taper gently at right beacon tip so endpoint indicator glides smoothly
    const edgeEnvelope = 0.85 + 0.15 * Math.sin(t * Math.PI);
    const rawY = baseY + (primary + secondary) * edgeEnvelope;
    const y = Math.min(height - 2.5, Math.max(2.5, rawY));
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

  const width = 150;
  const height = 34;
  const padY = 5;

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
    if (points.length === 0) {
      return "pending";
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

  const sampleNorms = useMemo(() => {
    if (points.length === 0) return [];
    const maxVal = Math.max(120, ...points.map((p) => p.latencyMs || 0));
    return points.map((p) => Math.min(1, Math.max(0.08, (p.latencyMs || 0) / maxVal)));
  }, [points]);

  const initialPaths = useMemo(
    () => buildSmoothWavePaths(sampleNorms, width, height, padY, 0, healthState),
    [sampleNorms, healthState]
  );

  // Continuous anime.js wave phase + glowing ray sweep driven directly on SVG DOM nodes
  useEffect(() => {
    const waveEl = wavePathRef.current;
    const areaEl = areaPathRef.current;
    const gradEl = rayGradRef.current;
    const dotEl = beaconDotRef.current;
    const ringEl = beaconRingRef.current;
    if (!waveEl) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion) {
      waveEl.setAttribute("d", initialPaths.lineD);
      if (areaEl) areaEl.setAttribute("d", initialPaths.areaD);
      return;
    }

    const anims: anime.AnimeInstance[] = [];
    const flowDriver = { phase: 0 };

    const flowDuration =
      healthState === "down"
        ? 900
        : healthState === "degraded"
          ? 1150
          : healthState === "pending"
            ? 2400
            : 2800;

    anims.push(
      anime({
        targets: flowDriver,
        phase: Math.PI * 2,
        duration: flowDuration,
        easing: "linear",
        loop: true,
        update: () => {
          const next = buildSmoothWavePaths(
            sampleNorms,
            width,
            height,
            padY,
            flowDriver.phase,
            healthState
          );
          waveEl.setAttribute("d", next.lineD);
          if (areaEl) areaEl.setAttribute("d", next.areaD);
          if (dotEl) {
            dotEl.setAttribute("cx", next.lastX.toFixed(1));
            dotEl.setAttribute("cy", next.lastY.toFixed(1));
          }
          if (ringEl) {
            ringEl.setAttribute("cx", next.lastX.toFixed(1));
            ringEl.setAttribute("cy", next.lastY.toFixed(1));
          }
          if (gradEl) {
            const x1 = Math.round(15 + Math.sin(flowDriver.phase) * 35);
            const x2 = x1 + 70;
            gradEl.setAttribute("x1", `${x1}%`);
            gradEl.setAttribute("x2", `${x2}%`);
          }
        },
      })
    );

    if (ringEl) {
      anims.push(
        anime({
          targets: ringEl,
          r: healthState === "down" ? [2.6, 7.2] : healthState === "degraded" ? [2.4, 6.2] : [2.2, 5.2],
          opacity: healthState === "down" ? [0.95, 0] : [0.75, 0],
          duration: healthState === "down" ? 650 : healthState === "degraded" ? 950 : 2200,
          easing: "easeOutExpo",
          loop: true,
        })
      );
    }

    if (healthState === "down") {
      anims.push(
        anime({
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

    return () => {
      for (const a of anims) a.pause();
      anime.remove([waveEl, areaEl, gradEl, dotEl, ringEl].filter(Boolean));
    };
  }, [sampleNorms, healthState, initialPaths]);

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
        : healthState === "pending"
          ? {
              stroke: "#0d9488",
              crest: "#99f6e4",
              boxClass: "bg-gray-50/80 border-gray-200",
              badgeClass: "bg-zinc-100 text-zinc-600",
              badgeText: "FLOW",
            }
          : {
              stroke: "#10b981",
              crest: "#a7f3d0",
              boxClass: "bg-gray-50/80 border-gray-100",
              badgeClass: "bg-emerald-100/80 text-emerald-700",
              badgeText: "LIVE",
            };

  return (
    <div
      className={`flex items-center justify-between gap-2 border rounded px-2 py-1 transition-colors duration-300 ${theme.boxClass}`}
      title={
        points.length > 0
          ? `State: ${theme.badgeText} • Last ${points.length} checks • Latest: ${effectiveLatency}ms`
          : `State: ${theme.badgeText} • Live telemetry flow`
      }
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-8 overflow-visible"
        aria-label="Live monitor flowing wave sparkline"
      >
        <defs>
          <linearGradient id={`area-${safeId}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={theme.stroke} stopOpacity="0.25" />
            <stop offset="100%" stopColor={theme.stroke} stopOpacity="0.02" />
          </linearGradient>
          <linearGradient ref={rayGradRef} id={`ray-${safeId}`} x1="0%" y1="0%" x2="80%" y2="0%">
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
          strokeWidth={healthState === "degraded" ? "2.1" : "1.9"}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={healthState === "down" ? "5 4" : undefined}
        />
        <circle
          ref={beaconRingRef}
          cx={initialPaths.lastX}
          cy={initialPaths.lastY}
          r={2.5}
          fill={theme.stroke}
          opacity="0.7"
        />
        <circle
          ref={beaconDotRef}
          cx={initialPaths.lastX}
          cy={initialPaths.lastY}
          r={2.4}
          fill={theme.stroke}
        />
      </svg>
      <div className="flex flex-col items-end shrink-0 leading-tight">
        <span className={`px-1.5 py-0.5 text-[8px] font-mono font-bold uppercase rounded ${theme.badgeClass}`}>
          {theme.badgeText}
        </span>
        <span className="text-[9px] font-mono text-gray-500 tabular-nums mt-0.5">
          {points.length > 0 ? `${points.length}pt` : "WAIT"}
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
