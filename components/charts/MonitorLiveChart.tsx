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

  const groupRef = useRef<SVGGElement | null>(null);
  const basePathRef = useRef<SVGPathElement | null>(null);
  const tracerPathRef = useRef<SVGPathElement | null>(null);
  const beaconRingRef = useRef<SVGCircleElement | null>(null);
  const scanRectRef = useRef<SVGRectElement | null>(null);

  const width = 140;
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

  const coords = useMemo(() => {
    if (points.length === 0) return [];
    const maxVal = Math.max(100, ...points.map((p) => p.latencyMs || 0));
    const range = Math.max(1, maxVal);
    return points.map((p, idx) => {
      const x =
        points.length === 1 ? width / 2 : (idx / (points.length - 1)) * (width - 10) + 5;
      const norm = Math.max(0, p.latencyMs || 0) / range;
      const y = height - padY - norm * (height - padY * 2);
      return { x, y, p };
    });
  }, [points]);

  const linePathD = useMemo(() => {
    if (coords.length === 0) return "";
    if (coords.length === 1) {
      return `M 4,${coords[0].y.toFixed(1)} L ${width - 4},${coords[0].y.toFixed(1)}`;
    }
    return coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
  }, [coords]);

  const areaPath = useMemo(() => {
    if (coords.length <= 1) return "";
    return `M ${coords[0].x.toFixed(1)},${height} L ${coords
      .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" L ")} L ${coords[coords.length - 1].x.toFixed(1)},${height} Z`;
  }, [coords]);

  const latestSignature = `${points.length}:${latest?.timestamp || ""}:${latest?.latencyMs ?? ""}`;

  // Animate pending scanner bar when awaiting first samples
  useEffect(() => {
    if (points.length > 0 || !scanRectRef.current) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const scanEl = scanRectRef.current;
    anime.remove(scanEl);
    const scanAnim = anime({
      targets: scanEl,
      translateX: [0, width - 28],
      duration: healthState === "down" ? 800 : 1800,
      direction: "alternate",
      easing: "easeInOutSine",
      loop: true,
    });
    return () => {
      scanAnim.pause();
      anime.remove(scanEl);
    };
  }, [points.length, healthState]);

  // Real-time anime.js telemetry motion driven directly by healthState & incoming sample updates
  useEffect(() => {
    if (points.length === 0) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const baseEl = basePathRef.current;
    const tracerEl = tracerPathRef.current;
    const haloEl = beaconRingRef.current;
    const grpEl = groupRef.current;
    const animations: anime.AnimeInstance[] = [];

    if (tracerEl && linePathD) {
      const len = Math.max(40, tracerEl.getTotalLength ? tracerEl.getTotalLength() : 140);
      const packetLen = healthState === "down" ? 10 : healthState === "degraded" ? 16 : 22;
      tracerEl.setAttribute("stroke-dasharray", `${packetLen} ${len + 30}`);

      animations.push(
        anime({
          targets: tracerEl,
          strokeDashoffset: [packetLen, -(len + 12)],
          duration: healthState === "down" ? 650 : healthState === "degraded" ? 1050 : 2400,
          easing: "linear",
          loop: true,
        })
      );
    }

    if (haloEl) {
      animations.push(
        anime({
          targets: haloEl,
          r: healthState === "down" ? [2.5, 7.2] : healthState === "degraded" ? [2.2, 6] : [2, 4.8],
          opacity: healthState === "down" ? [0.95, 0] : [0.8, 0],
          duration: healthState === "down" ? 650 : healthState === "degraded" ? 950 : 2100,
          easing: "easeOutExpo",
          loop: true,
        })
      );
    }

    if (grpEl && healthState === "degraded") {
      animations.push(
        anime({
          targets: grpEl,
          translateY: [-0.8, 0.8],
          duration: 240,
          direction: "alternate",
          easing: "easeInOutSine",
          loop: true,
        })
      );
    } else if (baseEl && healthState === "down") {
      animations.push(
        anime({
          targets: baseEl,
          opacity: [1, 0.35, 1],
          duration: 650,
          easing: "easeInOutQuad",
          loop: true,
        })
      );
    } else if (baseEl) {
      baseEl.style.opacity = "1";
    }

    return () => {
      for (const anim of animations) anim.pause();
      anime.remove([baseEl, tracerEl, haloEl, grpEl].filter(Boolean));
    };
  }, [points.length, healthState, linePathD, latestSignature]);

  if (points.length === 0) {
    const isOfflinePending = healthState === "down";
    return (
      <div
        className={`h-9 flex items-center justify-between gap-2 px-2 rounded border border-dashed ${
          isOfflinePending
            ? "bg-red-50/70 border-red-200 text-red-600"
            : "bg-gray-50/80 border-gray-200 text-gray-400"
        }`}
      >
        <svg viewBox={`0 0 ${width} 14`} className="w-full h-3.5 overflow-hidden" aria-label="Scanning monitor">
          <line
            x1="4"
            y1="7"
            x2={width - 4}
            y2="7"
            stroke={isOfflinePending ? "#fca5a5" : "#e5e7eb"}
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
          <rect
            ref={scanRectRef}
            x="0"
            y="4"
            width="28"
            height="6"
            rx="3"
            fill={isOfflinePending ? "#ef4444" : "#10b981"}
            opacity="0.75"
          />
        </svg>
        <span className="text-[9px] font-mono uppercase tracking-wider shrink-0">
          {isOfflinePending ? "DOWN" : "SCANNING"}
        </span>
      </div>
    );
  }

  const theme =
    healthState === "down"
      ? {
          stroke: "#dc2626",
          glow: "#f87171",
          boxClass: "bg-red-50/70 border-red-200",
          badgeClass: "bg-red-100 text-red-700",
          badgeText: "FAULT",
        }
      : healthState === "degraded"
        ? {
            stroke: "#ea580c",
            glow: "#fbbf24",
            boxClass: "bg-amber-50/70 border-amber-200",
            badgeClass: "bg-amber-100 text-amber-800",
            badgeText: "SPIKE",
          }
        : {
            stroke: "#10b981",
            glow: "#6ee7b7",
            boxClass: "bg-gray-50/80 border-gray-100",
            badgeClass: "bg-emerald-100/80 text-emerald-700",
            badgeText: "LIVE",
          };

  const latestCoord = coords[coords.length - 1];

  return (
    <div
      className={`flex items-center justify-between gap-2 border rounded px-2 py-1 transition-colors duration-300 ${theme.boxClass}`}
      title={`State: ${theme.badgeText} • Last ${points.length} checks • Latest: ${effectiveLatency}ms`}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-8 overflow-visible"
        aria-label="Live monitor telemetry sparkline"
      >
        <defs>
          <linearGradient id={`grad-${safeId}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={theme.stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={theme.stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <g ref={groupRef}>
          {areaPath && <path d={areaPath} fill={`url(#grad-${safeId})`} />}
          {linePathD && (
            <path
              ref={basePathRef}
              d={linePathD}
              fill="none"
              stroke={theme.stroke}
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={healthState === "down" ? "4 3" : undefined}
            />
          )}
          {linePathD && (
            <path
              ref={tracerPathRef}
              d={linePathD}
              fill="none"
              stroke={theme.glow}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {coords.map((c, idx) =>
            c.p.status === "down" && idx !== coords.length - 1 ? (
              <circle
                key={`${c.p.timestamp}-${idx}`}
                cx={c.x}
                cy={c.y}
                r={2.1}
                fill="#dc2626"
              />
            ) : null
          )}
          {latestCoord && (
            <>
              <circle
                ref={beaconRingRef}
                cx={latestCoord.x}
                cy={latestCoord.y}
                r={2.4}
                fill={theme.stroke}
                opacity="0.7"
              />
              <circle
                cx={latestCoord.x}
                cy={latestCoord.y}
                r={2.3}
                fill={healthState === "down" ? "#dc2626" : theme.stroke}
              />
            </>
          )}
        </g>
      </svg>
      <div className="flex flex-col items-end shrink-0 leading-tight">
        <span className={`px-1.5 py-0.5 text-[8px] font-mono font-bold uppercase rounded ${theme.badgeClass}`}>
          {theme.badgeText}
        </span>
        <span className="text-[9px] font-mono text-gray-500 tabular-nums mt-0.5">
          {points.length}pt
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
