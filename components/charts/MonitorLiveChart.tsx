"use client";

import React, { useMemo, useState } from "react";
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

export function MonitorSparkline({
  samples,
  isError = false,
}: {
  samples?: SparklinePoint[];
  isError?: boolean;
}) {
  const safeId = React.useId().replace(/:/g, "");
  const points = useMemo(() => (Array.isArray(samples) ? samples.slice(-15) : []), [samples]);

  if (points.length === 0) {
    return (
      <div className="h-8 flex items-center justify-center text-[10px] font-mono text-gray-400 bg-gray-50/70 rounded border border-dashed border-gray-200">
        Awaiting samples...
      </div>
    );
  }

  const width = 140;
  const height = 32;
  const padY = 4;
  const maxVal = Math.max(100, ...points.map((p) => p.latencyMs || 0));
  const minVal = 0;
  const range = Math.max(1, maxVal - minVal);

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? width / 2 : (idx / (points.length - 1)) * (width - 8) + 4;
    const norm = (Math.max(0, p.latencyMs || 0) - minVal) / range;
    const y = height - padY - norm * (height - padY * 2);
    return { x, y, p };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath =
    coords.length > 1
      ? `M ${coords[0].x.toFixed(1)},${height} L ${coords
          .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
          .join(" L ")} L ${coords[coords.length - 1].x.toFixed(1)},${height} Z`
      : "";

  const latest = points[points.length - 1];
  const strokeColor = isError || latest?.status === "down" ? "#ef4444" : "#10b981";

  return (
    <div
      className="flex items-center justify-between gap-2 bg-gray-50/80 border border-gray-100 rounded px-2 py-1"
      title={`Last ${points.length} checks • Latest: ${latest?.latencyMs ?? 0}ms`}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-7 overflow-visible"
        aria-label="Monitor latency sparkline"
      >
        <defs>
          <linearGradient id={`grad-${safeId}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {areaPath && <path d={areaPath} fill={`url(#grad-${safeId})`} />}
        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke={strokeColor}
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}
        {coords.map((c, idx) =>
          c.p.status === "down" || idx === coords.length - 1 ? (
            <circle
              key={`${c.p.timestamp}-${idx}`}
              cx={c.x}
              cy={c.y}
              r={c.p.status === "down" ? 2.6 : 2.1}
              fill={c.p.status === "down" ? "#dc2626" : strokeColor}
            />
          ) : null
        )}
      </svg>
      <span className="text-[9px] font-mono text-gray-500 shrink-0 tabular-nums">
        {points.length}pt
      </span>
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
