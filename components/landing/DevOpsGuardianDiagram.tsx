"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Pause, Play, ArrowRight } from "lucide-react";

type ScenarioId = "nominal" | "drift" | "surge";
type NodeId = "github" | "docker" | "core" | "drift" | "monitor" | "pipelines";

interface ScenarioMeta {
  id: ScenarioId;
  label: string;
  accentHex: string;
  badgeText: string;
  badgeClasses: string;
  dockerSpec: string;
  driftResult: string;
  monitorMetric: string;
  pipelineResult: string;
  logLine: string;
  ecgPath: string;
}

const SCENARIOS: Record<ScenarioId, ScenarioMeta> = {
  nominal: {
    id: "nominal",
    label: "Nominal Sync",
    accentHex: "#10b981",
    badgeText: "ALL SYSTEMS SYNCHRONIZED",
    badgeClasses: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dockerSpec: "PORT 3000 · MEM 512M",
    driftResult: "0 DRIFTS · HASH MATCH",
    monitorMetric: "24ms P95 · 99.99% UP",
    pipelineResult: "GATE PASS · READY",
    logLine:
      "[SYNC] Dockerfile spec (SHA a94f2c) matches 4/4 running containers · gRPC heartbeat 24ms OK",
    ecgPath:
      "M 404 172 L 420 172 L 426 168 L 432 172 L 438 172 L 442 176 L 448 150 L 454 186 L 460 172 L 470 172 L 478 164 L 486 172 L 516 172",
  },
  drift: {
    id: "drift",
    label: "Drift Detected",
    accentHex: "#f59e0b",
    badgeText: "CONFIG DRIFT FLAGGED",
    badgeClasses: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    dockerSpec: "PORT 8080 (HOTFIX!)",
    driftResult: "2 DIFFS · PORT + ENV",
    monitorMetric: "41ms P95 · ALERT SENT",
    pipelineResult: "HOLD DEPLOY · REVIEW",
    logLine:
      "[DRIFT] Runtime mismatch on api-prod: expected PORT=3000, found PORT=8080 · Telegram alert sent",
    ecgPath:
      "M 404 172 L 418 172 L 424 162 L 430 178 L 436 172 L 442 158 L 448 184 L 456 154 L 464 182 L 474 164 L 486 172 L 516 172",
  },
  surge: {
    id: "surge",
    label: "Latency Surge",
    accentHex: "#f97316",
    badgeText: "LATENCY GATE TRIPPED",
    badgeClasses: "border-orange-500/40 bg-orange-500/15 text-orange-300",
    dockerSpec: "CPU 94% · 612ms TTFB",
    driftResult: "SPEC VALID · LOAD HIGH",
    monitorMetric: "612ms SPIKE · RETRY",
    pipelineResult: "GATE BLOCKED · ROLLBACK",
    logLine:
      "[SURGE] gRPC probe exceeded 500ms threshold (612ms P95) · A/B rollout halted automatically",
  ecgPath:
      "M 404 172 L 414 172 L 418 152 L 424 190 L 430 156 L 436 186 L 444 150 L 452 192 L 460 154 L 468 188 L 478 160 L 488 172 L 516 172",
  },
};

const NODE_DETAILS: Record<
  NodeId,
  {
    code: string;
    title: string;
    href: string;
    cta: string;
    description: (s: ScenarioMeta) => string;
  }
> = {
  github: {
    code: "SRC.01",
    title: "GitHub Spec Anchor",
    href: "/drift",
    cta: "Inspect Repo Specs",
    description: () =>
      "Reads your authoritative Dockerfile, compose ports, env keys, and memory limits directly from GitHub as the ground-truth state.",
  },
  docker: {
    code: "RT.02",
    title: "Live Docker Runtime",
    href: "/console",
    cta: "Open Web Shell",
    description: (s) =>
      `Streams active container inspect state (${s.dockerSpec}) into the guardian engine to catch manual hotfixes in real time.`,
  },
  core: {
    code: "CORE.00",
    title: "DriftSeeker Guardian Engine",
    href: "/dashboard",
    cta: "Open Control Plane",
    description: (s) =>
      `Correlates declarative infrastructure specs, gRPC heartbeat telemetry, and Redis WebSocket pub/sub events (${s.badgeText.toLowerCase()}).`,
  },
  drift: {
    code: "MOD.03",
    title: "Drift Detection Engine",
    href: "/drift",
    cta: "Launch Drift Diff",
    description: (s) =>
      `Performs key-by-key parity verification against production containers: current status reports ${s.driftResult}.`,
  },
  monitor: {
    code: "MOD.04",
    title: "gRPC Live Monitors",
    href: "/monitors",
    cta: "View Live ECG Monitors",
    description: (s) =>
      `Continuous Node.js + gRPC health probing with real-time ECG telemetry and instant Telegram notifications (${s.monitorMetric}).`,
  },
  pipelines: {
    code: "MOD.05",
    title: "Automated A/B Pipelines",
    href: "/pipelines",
    cta: "Configure A/B Gates",
    description: (s) =>
      `Validates candidate GitHub branches against baseline latency and throughput thresholds (${s.pipelineResult}).`,
  },
};

const WIRE_CONNECTIONS: Record<NodeId, string[]> = {
  github: ["github-core"],
  docker: ["docker-core"],
  core: ["github-core", "docker-core", "core-drift", "core-monitor", "core-pipelines"],
  drift: ["github-core", "docker-core", "core-drift"],
  monitor: ["docker-core", "core-monitor"],
  pipelines: ["github-core", "core-pipelines"],
};

export default function DevOpsGuardianDiagram({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  const [scenario, setScenario] = useState<ScenarioId>("nominal");
  const [selectedNode, setSelectedNode] = useState<NodeId>("core");
  const [hoveredNode, setHoveredNode] = useState<NodeId | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  const activeScenario = SCENARIOS[scenario];
  const inspectedNode = hoveredNode ?? selectedNode;
  const inspectedDetail = NODE_DETAILS[inspectedNode];
  const activeWires = WIRE_CONNECTIONS[inspectedNode];

  const isWireHighlighted = (wireId: string) =>
    activeWires.includes(wireId);

  const wireStrokeColor = (wireId: string) => {
    if (scenario === "drift" && (wireId === "docker-core" || wireId === "core-drift")) {
      return "#ef4444";
    }
    if (scenario === "surge" && (wireId === "core-monitor" || wireId === "core-pipelines")) {
      return "#f97316";
    }
    return activeScenario.accentHex;
  };

  const flowClass =
    scenario === "surge" ? "animate-svg-flow-slow" : "animate-svg-flow";
  const playStateStyle = isPaused ? "paused" : "running";

  const handleNodeKeyDown = (
    e: React.KeyboardEvent<SVGGElement>,
    nodeId: NodeId
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelectedNode(nodeId);
    }
  };

  const nodeHighlightRing = (nodeId: NodeId) => {
    const isFocused = inspectedNode === nodeId;
    if (nodeId === "docker" && scenario === "drift") {
      return isFocused ? "#ef4444" : "#f59e0b";
    }
    if ((nodeId === "monitor" || nodeId === "pipelines") && scenario === "surge") {
      return "#f97316";
    }
    return isFocused ? activeScenario.accentHex : "#3f3f46";
  };

  return (
    <section
      aria-label="Interactive DriftSeeker Architecture Topology"
      className="animate-hero-fade w-full max-w-7xl mx-auto mt-10 mb-6"
      style={{ animationDelay: "0.52s" }}
    >
      <div className="border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-[10px_10px_0px_0px_rgba(24,24,27,0.14)] overflow-hidden">
        {/* Console Control Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-zinc-800 bg-zinc-900/60">
          <div className="flex items-center gap-3">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              {!isPaused && (
                <span
                  className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full opacity-70"
                  style={{ backgroundColor: activeScenario.accentHex }}
                />
              )}
              <span
                className="relative inline-flex h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: activeScenario.accentHex }}
              />
            </span>
            <span className="font-mono text-[11px] sm:text-xs tracking-[0.18em] uppercase text-zinc-300">
              Guardian Topology // System Core
            </span>
            <span
              className={`hidden md:inline-flex items-center px-2 py-0.5 border font-mono text-[10px] uppercase tracking-wider ${activeScenario.badgeClasses}`}
            >
              {activeScenario.badgeText}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(Object.keys(SCENARIOS) as ScenarioId[]).map((key) => {
              const item = SCENARIOS[key];
              const isSelected = scenario === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setScenario(key)}
                  className={`px-2.5 py-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                    isSelected
                      ? "border-zinc-100 bg-zinc-100 text-zinc-950 font-semibold"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setIsPaused((prev) => !prev)}
              aria-label={isPaused ? "Play topology animation" : "Pause topology animation"}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500 hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {isPaused ? <Play size={11} aria-hidden="true" /> : <Pause size={11} aria-hidden="true" />}
              <span>{isPaused ? "Play" : "Pause"}</span>
            </button>
          </div>
        </div>

        {/* Main Interactive Topology SVG */}
        <div className="relative px-2 sm:px-6 py-4 bg-[radial-gradient(circle_at_center,rgba(39,39,42,0.35)_0%,rgba(9,9,11,1)_72%)]">
          <svg
            viewBox="0 0 920 340"
            className="w-full h-auto select-none"
            role="img"
            aria-label="Interactive diagram showing GitHub Spec and Docker Runtime feeding DriftSeeker Core, branching into Drift Engine, gRPC Monitors, and A/B Pipelines."
          >
            <defs>
              <pattern
                id="topology-dot-grid"
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
              >
                <circle cx="1.5" cy="1.5" r="1" fill="#27272a" />
              </pattern>
            </defs>

            <rect
              x="0"
              y="0"
              width="920"
              height="340"
              fill="url(#topology-dot-grid)"
              opacity="0.7"
            />

            {/* Connecting Signal Wires: Base Rails */}
            <g fill="none" stroke="#27272a" strokeWidth="2">
              <path d="M 244 96 C 320 96, 332 152, 396 156" />
              <path d="M 244 244 C 320 244, 332 188, 396 184" />
              <path d="M 524 152 C 588 148, 608 72, 676 72" />
              <path d="M 526 170 L 676 170" />
              <path d="M 524 188 C 588 192, 608 268, 676 268" />
            </g>

            {/* Animated Telemetry Flows */}
            <g fill="none" strokeLinecap="round">
              {[
                { id: "github-core", d: "M 244 96 C 320 96, 332 152, 396 156" },
                { id: "docker-core", d: "M 244 244 C 320 244, 332 188, 396 184" },
                { id: "core-drift", d: "M 524 152 C 588 148, 608 72, 676 72" },
                { id: "core-monitor", d: "M 526 170 L 676 170" },
                { id: "core-pipelines", d: "M 524 188 C 588 192, 608 268, 676 268" },
              ].map((wire) => {
                const highlighted = isWireHighlighted(wire.id);
                return (
                  <path
                    key={wire.id}
                    d={wire.d}
                    stroke={wireStrokeColor(wire.id)}
                    strokeWidth={highlighted ? 2.5 : 1.75}
                    strokeDasharray="6 10"
                    opacity={highlighted ? 0.95 : 0.35}
                    className={flowClass}
                    style={{ animationPlayState: playStateStyle }}
                  />
                );
              })}
            </g>

            {/* Scenario Inline Callout Badge on Wire */}
            {scenario === "drift" && (
              <g transform="translate(264, 198)">
                <rect
                  x="0"
                  y="0"
                  width="112"
                  height="22"
                  rx="2"
                  fill="#18181b"
                  stroke="#ef4444"
                  strokeWidth="1"
                />
                <text
                  x="56"
                  y="14.5"
                  textAnchor="middle"
                  fill="#fca5a5"
                  fontSize="9.5"
                  fontFamily="monospace"
                >
                  DIFF: 3000 ≠ 8080
                </text>
              </g>
            )}

            {scenario === "surge" && (
              <g transform="translate(546, 140)">
                <rect
                  x="0"
                  y="0"
                  width="106"
                  height="22"
                  rx="2"
                  fill="#18181b"
                  stroke="#f97316"
                  strokeWidth="1"
                />
                <text
                  x="53"
                  y="14.5"
                  textAnchor="middle"
                  fill="#fdba74"
                  fontSize="9.5"
                  fontFamily="monospace"
                >
                  P95: 612ms SPIKE
                </text>
              </g>
            )}

            {/* LEFT NODE 1: GITHUB SPEC */}
            <g
              role="button"
              tabIndex={0}
              aria-label="Inspect GitHub Spec Anchor"
              onClick={() => setSelectedNode("github")}
              onMouseEnter={() => setHoveredNode("github")}
              onMouseLeave={() => setHoveredNode(null)}
              onKeyDown={(e) => handleNodeKeyDown(e, "github")}
              className="cursor-pointer focus:outline-none"
            >
              <rect
                x="32"
                y="54"
                width="212"
                height="84"
                rx="3"
                fill="#09090b"
                stroke={nodeHighlightRing("github")}
                strokeWidth={inspectedNode === "github" ? 2 : 1.25}
              />
              <circle cx="50" cy="74" r="4" fill="#10b981" />
              <text
                x="62"
                y="78"
                fill="#71717a"
                fontSize="10"
                fontFamily="monospace"
                letterSpacing="1.4"
              >
                DESIRED SPEC
              </text>
              <text
                x="46"
                y="102"
                fill="#f4f4f5"
                fontSize="14"
                fontWeight="700"
                fontFamily="var(--font-orbitron), sans-serif"
              >
                GITHUB SPEC
              </text>
              <text
                x="46"
                y="123"
                fill="#a1a1aa"
                fontSize="10.5"
                fontFamily="monospace"
              >
                PORT 3000 · SHA a94f2c
              </text>
            </g>

            {/* LEFT NODE 2: LIVE DOCKER */}
            <g
              role="button"
              tabIndex={0}
              aria-label="Inspect Live Docker Runtime"
              onClick={() => setSelectedNode("docker")}
              onMouseEnter={() => setHoveredNode("docker")}
              onMouseLeave={() => setHoveredNode(null)}
              onKeyDown={(e) => handleNodeKeyDown(e, "docker")}
              className="cursor-pointer focus:outline-none"
            >
              <rect
                x="32"
                y="202"
                width="212"
                height="84"
                rx="3"
                fill="#09090b"
                stroke={nodeHighlightRing("docker")}
                strokeWidth={inspectedNode === "docker" ? 2 : 1.25}
              />
              <circle
                cx="50"
                cy="222"
                r="4"
                fill={
                  scenario === "drift"
                    ? "#ef4444"
                    : scenario === "surge"
                      ? "#f97316"
                      : "#10b981"
                }
              />
              <text
                x="62"
                y="226"
                fill="#71717a"
                fontSize="10"
                fontFamily="monospace"
                letterSpacing="1.4"
              >
                LIVE RUNTIME
              </text>
              <text
                x="46"
                y="250"
                fill="#f4f4f5"
                fontSize="14"
                fontWeight="700"
                fontFamily="var(--font-orbitron), sans-serif"
              >
                DOCKER CONTAINERS
              </text>
              <text
                x="46"
                y="271"
                fill={scenario === "drift" ? "#fca5a5" : "#a1a1aa"}
                fontSize="10.5"
                fontFamily="monospace"
              >
                {activeScenario.dockerSpec}
              </text>
            </g>

            {/* CENTER HUB: DRIFTSEEKER GUARDIAN CORE */}
            <g
              role="button"
              tabIndex={0}
              aria-label="Inspect DriftSeeker Core Hub"
              onClick={() => setSelectedNode("core")}
              onMouseEnter={() => setHoveredNode("core")}
              onMouseLeave={() => setHoveredNode(null)}
              onKeyDown={(e) => handleNodeKeyDown(e, "core")}
              className="cursor-pointer focus:outline-none"
            >
              {/* Outer concentric rotating radar rings */}
              <circle
                cx="460"
                cy="170"
                r="102"
                fill="none"
                stroke={activeScenario.accentHex}
                strokeWidth="1"
                strokeDasharray="6 10"
                opacity="0.32"
                className="animate-radar-spin"
                style={{ animationPlayState: playStateStyle }}
              />
              <circle
                cx="460"
                cy="170"
                r="82"
                fill="none"
                stroke={activeScenario.accentHex}
                strokeWidth="1.2"
                strokeDasharray="14 8 3 8"
                opacity="0.52"
                className="animate-radar-spin-reverse"
                style={{ animationPlayState: playStateStyle }}
              />

              {/* Core Chassis */}
              <circle
                cx="460"
                cy="170"
                r="66"
                fill="#09090b"
                stroke={nodeHighlightRing("core")}
                strokeWidth={inspectedNode === "core" ? 2.2 : 1.5}
              />

              <text
                x="460"
                y="134"
                textAnchor="middle"
                fill="#a1a1aa"
                fontSize="9"
                fontFamily="monospace"
                letterSpacing="1.6"
              >
                GUARDIAN CORE
              </text>

              {/* Live SVG ECG Telemetry inside Core */}
              <path
                d={activeScenario.ecgPath}
                fill="none"
                stroke={activeScenario.accentHex}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={activeScenario.ecgPath}
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray="12 60"
                opacity="0.7"
                className={flowClass}
                style={{ animationPlayState: playStateStyle }}
              />

              <text
                x="460"
                y="206"
                textAnchor="middle"
                fill="#f4f4f5"
                fontSize="10.5"
                fontWeight="700"
                fontFamily="var(--font-orbitron), sans-serif"
                letterSpacing="1.1"
              >
                DRIFTSEEKER
              </text>
            </g>

            {/* RIGHT NODE 1: DRIFT ENGINE */}
            <g
              role="button"
              tabIndex={0}
              aria-label="Inspect Drift Detection Engine"
              onClick={() => setSelectedNode("drift")}
              onMouseEnter={() => setHoveredNode("drift")}
              onMouseLeave={() => setHoveredNode(null)}
              onKeyDown={(e) => handleNodeKeyDown(e, "drift")}
              className="cursor-pointer focus:outline-none"
            >
              <rect
                x="676"
                y="34"
                width="212"
                height="76"
                rx="3"
                fill="#09090b"
                stroke={nodeHighlightRing("drift")}
                strokeWidth={inspectedNode === "drift" ? 2 : 1.25}
              />
              <circle
                cx="694"
                cy="54"
                r="4"
                fill={scenario === "drift" ? "#f59e0b" : "#10b981"}
              />
              <text
                x="706"
                y="58"
                fill="#71717a"
                fontSize="9.5"
                fontFamily="monospace"
                letterSpacing="1.2"
              >
                PARITY CHECK
              </text>
              <text
                x="690"
                y="79"
                fill="#f4f4f5"
                fontSize="13.5"
                fontWeight="700"
                fontFamily="var(--font-orbitron), sans-serif"
              >
                DRIFT ENGINE
              </text>
              <text
                x="690"
                y="98"
                fill={scenario === "drift" ? "#fcd34d" : "#a1a1aa"}
                fontSize="10"
                fontFamily="monospace"
              >
                {activeScenario.driftResult}
              </text>
            </g>

            {/* RIGHT NODE 2: GRPC MONITORS */}
            <g
              role="button"
              tabIndex={0}
              aria-label="Inspect gRPC Live Monitors"
              onClick={() => setSelectedNode("monitor")}
              onMouseEnter={() => setHoveredNode("monitor")}
              onMouseLeave={() => setHoveredNode(null)}
              onKeyDown={(e) => handleNodeKeyDown(e, "monitor")}
              className="cursor-pointer focus:outline-none"
            >
              <rect
                x="676"
                y="132"
                width="212"
                height="76"
                rx="3"
                fill="#09090b"
                stroke={nodeHighlightRing("monitor")}
                strokeWidth={inspectedNode === "monitor" ? 2 : 1.25}
              />
              <circle
                cx="694"
                cy="152"
                r="4"
                fill={scenario === "surge" ? "#f97316" : "#10b981"}
              />
              <text
                x="706"
                y="156"
                fill="#71717a"
                fontSize="9.5"
                fontFamily="monospace"
                letterSpacing="1.2"
              >
                TELEMETRY STREAM
              </text>
              <text
                x="690"
                y="177"
                fill="#f4f4f5"
                fontSize="13.5"
                fontWeight="700"
                fontFamily="var(--font-orbitron), sans-serif"
              >
                GRPC MONITORS
              </text>
              <text
                x="690"
                y="196"
                fill={scenario === "surge" ? "#fdba74" : "#a1a1aa"}
                fontSize="10"
                fontFamily="monospace"
              >
                {activeScenario.monitorMetric}
              </text>
            </g>

            {/* RIGHT NODE 3: A/B PIPELINES */}
            <g
              role="button"
              tabIndex={0}
              aria-label="Inspect Automated A/B Pipelines"
              onClick={() => setSelectedNode("pipelines")}
              onMouseEnter={() => setHoveredNode("pipelines")}
              onMouseLeave={() => setHoveredNode(null)}
              onKeyDown={(e) => handleNodeKeyDown(e, "pipelines")}
              className="cursor-pointer focus:outline-none"
            >
              <rect
                x="676"
                y="230"
                width="212"
                height="76"
                rx="3"
                fill="#09090b"
                stroke={nodeHighlightRing("pipelines")}
                strokeWidth={inspectedNode === "pipelines" ? 2 : 1.25}
              />
              <circle
                cx="694"
                cy="250"
                r="4"
                fill={
                  scenario === "surge"
                    ? "#f97316"
                    : scenario === "drift"
                      ? "#f59e0b"
                      : "#10b981"
                }
              />
              <text
                x="706"
                y="254"
                fill="#71717a"
                fontSize="9.5"
                fontFamily="monospace"
                letterSpacing="1.2"
              >
                ACTIONS STRESS GATE
              </text>
              <text
                x="690"
                y="275"
                fill="#f4f4f5"
                fontSize="13.5"
                fontWeight="700"
                fontFamily="var(--font-orbitron), sans-serif"
              >
                A/B PIPELINES
              </text>
              <text
                x="690"
                y="294"
                fill="#a1a1aa"
                fontSize="10"
                fontFamily="monospace"
              >
                {activeScenario.pipelineResult}
              </text>
            </g>
          </svg>
        </div>

        {/* Live Inspector & Event Ticker Bar */}
        <div className="border-t border-zinc-800 bg-zinc-900/40 px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 border border-zinc-700 text-zinc-300">
                {inspectedDetail.code}
              </span>
              <h3 className="font-orbitron text-sm font-bold uppercase tracking-wider text-zinc-100">
                {inspectedDetail.title}
              </h3>
              <span className="font-mono text-[11px] text-zinc-500">
                (Click or hover nodes above to inspect)
              </span>
            </div>
            <p className="font-sans text-xs sm:text-sm text-zinc-400 max-w-3xl">
              {inspectedDetail.description(activeScenario)}
            </p>
            <p className="font-mono text-[11px] text-zinc-500 pt-1">
              {activeScenario.logLine}
            </p>
          </div>

          <Link
            href={isAuthenticated ? inspectedDetail.href : "#architecture"}
            className="group shrink-0 inline-flex items-center gap-2 self-start lg:self-center border border-zinc-700 bg-zinc-900 px-4 py-2 font-orbitron text-[11px] uppercase tracking-widest text-zinc-100 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <span>{inspectedDetail.cta}</span>
            <ArrowRight
              size={13}
              className="transition-transform duration-200 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>
    </section>
  );
}
