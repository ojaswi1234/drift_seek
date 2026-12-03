/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  X,
  Bell,
  Shield,
  AlertTriangle,
  CheckCircle,
  Save,
  RefreshCw,
  Activity,
  Lock,
  Gauge,
} from "lucide-react";
import {
  FullTelemetryPoint,
  MonitorTelemetryChart,
} from "@/components/charts/MonitorLiveChart";

export interface MonitorSettingsConfig {
  monitorId: string;
  monitorName?: string;
  monitorUrl: string;
  checkIntervalMinutes: number;
  useBlackboxProbe: boolean;
  telegramEnabled: boolean;
  telegramChatId: string;
  alertOnHighLatency: boolean;
  latencyThresholdMs: number;
  alertOnSslExpiry: boolean;
  sslExpiryAlertDays: number;
}

export interface HealthAuditReport {
  score: number;
  sslDaysUntilExpiry?: number | null;
  checks: Array<{
    name: string;
    passed: boolean;
    message: string;
    severity: "info" | "warning" | "critical";
  }>;
  recommendations: string[];
}

interface Monitor {
  id: string;
  name?: string;
  url: string;
}

interface SurgePredictionModalProps {
  isOpen: boolean;
  onClose: () => void;
  monitor: Monitor | null;
  initialTab?: "telemetry" | "config";
  onSaveConfig: (monitorId: string, config: Partial<MonitorSettingsConfig>) => Promise<void>;
  onGenerateReport: (monitorId: string) => Promise<HealthAuditReport | null>;
  onTriggerCheck: (monitorId: string) => Promise<void>;
}

interface LiveTelemetryState {
  source: string;
  summary: {
    sampleCount: number;
    avgLatencyMs: number;
    avgTtfbMs: number;
    p95Ms: number;
    uptimePercent: number;
    latest: FullTelemetryPoint | null;
  };
  series: FullTelemetryPoint[];
}

const SEVERITY_COLORS = {
  info: "bg-gray-50 text-gray-800 border-gray-200",
  warning: "bg-yellow-50 text-yellow-800 border-yellow-200",
  critical: "bg-red-50 text-red-800 border-red-200",
};

function createDefaultConfig(monitor?: Monitor | null): MonitorSettingsConfig {
  return {
    monitorId: monitor?.id || "",
    monitorName: monitor?.name || "",
    monitorUrl: monitor?.url || "",
    checkIntervalMinutes: 5,
    useBlackboxProbe: true,
    telegramEnabled: true,
    telegramChatId: "",
    alertOnHighLatency: true,
    latencyThresholdMs: 1500,
    alertOnSslExpiry: true,
    sslExpiryAlertDays: 14,
  };
}

export default function SurgePredictionModal({
  isOpen,
  onClose,
  monitor,
  initialTab = "telemetry",
  onSaveConfig,
  onGenerateReport,
  onTriggerCheck,
}: SurgePredictionModalProps) {
  const [activeTab, setActiveTab] = useState<"telemetry" | "config">(initialTab);
  const [config, setConfig] = useState<MonitorSettingsConfig>(() => createDefaultConfig(monitor));
  const [report, setReport] = useState<HealthAuditReport | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<LiveTelemetryState | null>(null);
  const [integrations, setIntegrations] = useState<{
    blackboxConfigured: boolean;
    prometheusConfigured: boolean;
  }>({ blackboxConfigured: false, prometheusConfigured: false });

  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingTelemetry, setIsLoadingTelemetry] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRunningAudit, setIsRunningAudit] = useState(false);
  const [isTriggeringCheck, setIsTriggeringCheck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const successTimerRef = useRef<number | null>(null);

  const showSuccess = useCallback((message: string) => {
    setSuccess(message);
    if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    successTimerRef.current = window.setTimeout(() => setSuccess(null), 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (successTimerRef.current) window.clearTimeout(successTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const loadConfig = useCallback(
    async (signal?: AbortSignal) => {
      if (!monitor) return;
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/monitor/${monitor.id}/surge-config`, { signal });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.message || "Failed to load monitor settings");
        }
        if (data.config) {
          setConfig((prev) => ({
            ...prev,
            monitorId: monitor.id,
            monitorName: monitor.name || "",
            monitorUrl: monitor.url,
            checkIntervalMinutes: Number(
              data.config.checkIntervalMinutes || data.config.baselineInterval || 5
            ),
            useBlackboxProbe: data.config.useBlackboxProbe ?? true,
            telegramEnabled: data.config.telegramEnabled ?? true,
            telegramChatId: String(data.config.telegramChatId || ""),
            alertOnHighLatency: data.config.alertOnHighLatency ?? true,
            latencyThresholdMs: Number(data.config.latencyThresholdMs || 1500),
            alertOnSslExpiry: data.config.alertOnSslExpiry ?? true,
            sslExpiryAlertDays: Number(data.config.sslExpiryAlertDays || 14),
          }));
          if (data.config.lastReadinessReport?.report) {
            setReport(data.config.lastReadinessReport.report);
          }
        }
        if (data.integrations) {
          setIntegrations(data.integrations);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setError(err?.message || "Failed to load monitor settings");
        }
      } finally {
        setIsLoading(false);
      }
    },
    [monitor]
  );

  const loadTelemetry = useCallback(
    async (signal?: AbortSignal, silent = false) => {
      if (!monitor) return;
      if (!silent) setIsLoadingTelemetry(true);
      try {
        const res = await fetch(`/api/monitor/${monitor.id}/telemetry?limit=60`, {
          cache: "no-store",
          signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as LiveTelemetryState;
        setLiveTelemetry(data);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.warn("Failed to load live telemetry:", err);
        }
      } finally {
        if (!silent) setIsLoadingTelemetry(false);
      }
    },
    [monitor]
  );

  useEffect(() => {
    if (!isOpen || !monitor) {
      setReport(null);
      setLiveTelemetry(null);
      setError(null);
      setSuccess(null);
      setActiveTab(initialTab);
      return;
    }

    setConfig(createDefaultConfig(monitor));
    setReport(null);
    setLiveTelemetry(null);
    setError(null);
    setSuccess(null);
    setActiveTab(initialTab);

    const controller = new AbortController();
    loadConfig(controller.signal);
    loadTelemetry(controller.signal);
    return () => controller.abort();
  }, [monitor, isOpen, initialTab, loadConfig, loadTelemetry]);

  useEffect(() => {
    if (!isOpen || !monitor || activeTab !== "telemetry") return;
    const timer = window.setInterval(() => {
      loadTelemetry(undefined, true);
    }, 15_000);
    return () => clearInterval(timer);
  }, [isOpen, monitor, activeTab, loadTelemetry]);

  const handleSaveConfig = async () => {
    if (!monitor) return;
    setIsSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await onSaveConfig(monitor.id, {
        checkIntervalMinutes: Math.min(60, Math.max(1, Number(config.checkIntervalMinutes) || 5)),
        useBlackboxProbe: config.useBlackboxProbe,
        telegramEnabled: config.telegramEnabled,
        telegramChatId: config.telegramChatId.trim(),
        alertOnHighLatency: config.alertOnHighLatency,
        latencyThresholdMs: Math.min(30000, Math.max(100, Number(config.latencyThresholdMs) || 1500)),
        alertOnSslExpiry: config.alertOnSslExpiry,
        sslExpiryAlertDays: Math.min(90, Math.max(1, Number(config.sslExpiryAlertDays) || 14)),
      });
      showSuccess("Monitor settings saved!");
    } catch (err: any) {
      setError(err?.message || "Failed to save settings");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunHealthAudit = async () => {
    if (!monitor) return;
    setIsRunningAudit(true);
    setError(null);
    try {
      const result = await onGenerateReport(monitor.id);
      if (result) {
        setReport(result);
        showSuccess("Live infrastructure audit completed!");
      }
    } catch (err: any) {
      setError(err?.message || "Failed to run health audit");
    } finally {
      setIsRunningAudit(false);
    }
  };

  const handleTriggerCheck = async () => {
    if (!monitor) return;
    setIsTriggeringCheck(true);
    setError(null);
    try {
      await onTriggerCheck(monitor.id);
      showSuccess("Manual ping completed!");
      await loadTelemetry();
    } catch (err: any) {
      setError(err?.message || "Failed to trigger check");
    } finally {
      setIsTriggeringCheck(false);
    }
  };

  if (!isOpen || !monitor) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-xs" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="monitor-detail-modal-title"
        className="relative bg-white text-gray-900 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 p-4 sm:p-6 border-b border-gray-100 shrink-0">
          <div className="min-w-0 flex-1">
            <h2 id="monitor-detail-modal-title" className="text-lg sm:text-2xl font-orbitron font-bold text-black truncate">
              {monitor.name || "Monitor Telemetry"}
            </h2>
            <p className="text-xs sm:text-sm text-gray-500 font-mono mt-1 truncate">{monitor.url}</p>
          </div>
          <button
            type="button"
            aria-label="Close monitor dialog"
            onClick={onClose}
            className="p-2 min-w-10 min-h-10 flex items-center justify-center text-gray-400 hover:text-black hover:bg-gray-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X size={22} />
          </button>
        </div>

        <div role="tablist" aria-label="Monitor views" className="flex flex-wrap border-b border-gray-100 shrink-0">
          {[
            { id: "telemetry", label: "Live Telemetry", icon: Activity },
            { id: "config", label: "Alerts & Diagnostics", icon: Shield },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id as "telemetry" | "config")}
              className={`flex-1 min-w-[130px] flex items-center justify-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? "text-black border-b-2 border-black"
                  : "text-gray-500 hover:text-gray-700 hover:bg-gray-50"
              }`}
            >
              <tab.icon size={15} className="shrink-0" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {error && (
            <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-lg border border-red-200 text-sm flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0" />
              <span className="break-words min-w-0">{error}</span>
            </div>
          )}
          {success && (
            <div className="mb-4 p-3 bg-green-50 text-green-600 rounded-lg border border-green-200 text-sm flex items-center gap-2">
              <CheckCircle size={16} className="shrink-0" />
              <span className="break-words min-w-0">{success}</span>
            </div>
          )}

          {activeTab === "telemetry" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-orbitron font-bold text-lg text-black flex items-center gap-2">
                    <Activity className="text-emerald-600" size={20} />
                    24/7 Live Probe Telemetry
                  </h3>
                  <p className="text-xs text-gray-500 font-mono mt-0.5">
                    Auto-refreshes every 15s while open • Red dots mark outages
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => loadTelemetry()}
                    disabled={isLoadingTelemetry}
                    className="px-3 py-1.5 bg-white border border-gray-200 text-black text-xs font-mono uppercase rounded-lg hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw size={13} className={isLoadingTelemetry ? "animate-spin" : ""} />
                    Sync
                  </button>
                  <button
                    type="button"
                    onClick={handleTriggerCheck}
                    disabled={isTriggeringCheck}
                    className="px-3 py-1.5 bg-black text-white text-xs font-mono uppercase rounded-lg hover:bg-zinc-800 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw size={13} className={isTriggeringCheck ? "animate-spin" : ""} />
                    {isTriggeringCheck ? "Pinging..." : "Ping Now"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 sm:p-3 min-w-0">
                  <p className="text-[10px] font-mono uppercase text-gray-500">Latest Latency</p>
                  <p className="text-lg sm:text-xl font-orbitron font-bold text-gray-900 mt-1 truncate">
                    {liveTelemetry?.summary?.latest
                      ? `${liveTelemetry.summary.latest.latencyMs}ms`
                      : "--"}
                  </p>
                </div>
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 sm:p-3 min-w-0">
                  <p className="text-[10px] font-mono uppercase text-gray-500">Avg Server TTFB</p>
                  <p className="text-lg sm:text-xl font-orbitron font-bold text-blue-700 mt-1 truncate">
                    {liveTelemetry?.summary?.avgTtfbMs
                      ? `${liveTelemetry.summary.avgTtfbMs}ms`
                      : "--"}
                  </p>
                </div>
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 sm:p-3 min-w-0">
                  <p className="text-[10px] font-mono uppercase text-gray-500">P95 Latency</p>
                  <p className="text-lg sm:text-xl font-orbitron font-bold text-orange-600 mt-1 truncate">
                    {liveTelemetry?.summary?.p95Ms ? `${liveTelemetry.summary.p95Ms}ms` : "--"}
                  </p>
                </div>
                <div className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 sm:p-3 min-w-0">
                  <p className="text-[10px] font-mono uppercase text-gray-500 truncate">
                    Uptime ({liveTelemetry?.summary?.sampleCount ?? 0} checks)
                  </p>
                  <p className="text-lg sm:text-xl font-orbitron font-bold text-emerald-600 mt-1 truncate">
                    {liveTelemetry?.summary
                      ? `${liveTelemetry.summary.uptimePercent}%`
                      : "--"}
                  </p>
                </div>
              </div>

              <MonitorTelemetryChart
                series={liveTelemetry?.series || []}
                p95Ms={liveTelemetry?.summary?.p95Ms || 0}
                source={liveTelemetry?.source || "mongodb-history"}
              />
            </div>
          )}

          {activeTab === "config" && (
            <div className="space-y-6">
              {isLoading ? (
                <div className="py-10 text-center text-xs font-mono text-gray-500">
                  Loading settings...
                </div>
              ) : (
                <>
                  <div className="bg-gray-50 rounded-xl p-4 sm:p-5 border border-gray-200 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-orbitron font-bold text-sm sm:text-base text-black flex items-center gap-2">
                        <Bell size={18} className="shrink-0" />
                        <span>Alert Rules &amp; Check Interval</span>
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            integrations.blackboxConfigured
                              ? "bg-green-100 text-green-700 border-green-200"
                              : "bg-gray-100 text-gray-600 border-gray-200"
                          }`}
                        >
                          Blackbox: {integrations.blackboxConfigured ? "Connected" : "Direct HTTP"}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border ${
                            integrations.prometheusConfigured
                              ? "bg-green-100 text-green-700 border-green-200"
                              : "bg-gray-100 text-gray-600 border-gray-200"
                          }`}
                        >
                          Prometheus: {integrations.prometheusConfigured ? "Connected" : "Mongo History"}
                        </span>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="check-interval-minutes"
                          className="block text-xs font-mono text-gray-600 uppercase mb-1"
                        >
                          Check Interval (minutes)
                        </label>
                        <input
                          id="check-interval-minutes"
                          type="number"
                          min={1}
                          max={60}
                          value={config.checkIntervalMinutes}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              checkIntervalMinutes: Math.max(1, Number(e.target.value) || 5),
                            }))
                          }
                          className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-mono outline-none focus:border-black"
                        />
                        <p className="text-[10px] text-gray-500 mt-1">
                          Watchtower check cadence (1m also opts into fast Prometheus tier).
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor="telegram-chat-id"
                          className="block text-xs font-mono text-gray-600 uppercase mb-1"
                        >
                          Telegram Chat ID
                        </label>
                        <input
                          id="telegram-chat-id"
                          type="text"
                          value={config.telegramChatId}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, telegramChatId: e.target.value }))
                          }
                          placeholder="e.g. 123456789 (via @userinfobot)"
                          className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-mono outline-none focus:border-black"
                        />
                        <p className="text-[10px] text-gray-500 mt-1">
                          Private per-monitor alert routing.
                        </p>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-gray-200">
                      <div className="bg-white p-3.5 rounded-lg border border-gray-200 space-y-2">
                        <label className="flex items-center gap-2 text-xs font-mono font-bold text-gray-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.alertOnHighLatency}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                alertOnHighLatency: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-black"
                          />
                          <Gauge size={14} /> High Latency Alert (ms)
                        </label>
                        <input
                          type="number"
                          min={100}
                          max={30000}
                          step={50}
                          disabled={!config.alertOnHighLatency}
                          value={config.latencyThresholdMs}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              latencyThresholdMs: Math.max(100, Number(e.target.value) || 1500),
                            }))
                          }
                          className="w-full px-3 py-1.5 border border-gray-200 rounded bg-white text-sm font-mono disabled:opacity-50"
                        />
                        <p className="text-[10px] text-gray-500">
                          Alerts when total response time exceeds threshold.
                        </p>
                      </div>

                      <div className="bg-white p-3.5 rounded-lg border border-gray-200 space-y-2">
                        <label className="flex items-center gap-2 text-xs font-mono font-bold text-gray-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.alertOnSslExpiry}
                            onChange={(e) =>
                              setConfig((prev) => ({
                                ...prev,
                                alertOnSslExpiry: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-black"
                          />
                          <Lock size={14} /> SSL Expiry Warning (days)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={90}
                          disabled={!config.alertOnSslExpiry}
                          value={config.sslExpiryAlertDays}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              sslExpiryAlertDays: Math.max(1, Number(e.target.value) || 14),
                            }))
                          }
                          className="w-full px-3 py-1.5 border border-gray-200 rounded bg-white text-sm font-mono disabled:opacity-50"
                        />
                        <p className="text-[10px] text-gray-500">
                          Alerts before HTTPS certificate expires.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <div className="flex flex-wrap gap-4 text-xs font-mono text-gray-700">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.telegramEnabled}
                            onChange={(e) =>
                              setConfig((prev) => ({ ...prev, telegramEnabled: e.target.checked }))
                            }
                            className="w-4 h-4 accent-black"
                          />
                          Telegram alerts enabled
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.useBlackboxProbe}
                            onChange={(e) =>
                              setConfig((prev) => ({ ...prev, useBlackboxProbe: e.target.checked }))
                            }
                            className="w-4 h-4 accent-black"
                          />
                          Blackbox multi-phase probe
                        </label>
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveConfig}
                        disabled={isSaving}
                        className="px-4 py-2 bg-black text-white text-xs font-mono uppercase tracking-wider rounded-lg hover:bg-zinc-800 disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                      >
                        <Save size={14} />
                        {isSaving ? "Saving..." : "Save Settings"}
                      </button>
                    </div>
                  </div>

                  <div className="bg-white rounded-xl p-5 border border-gray-200 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-orbitron font-bold text-base text-black">
                          Instant Infrastructure Audit
                        </h3>
                        <p className="text-xs text-gray-500">
                          Live verification of TLS cert validity, HTTP protocol, compression, and origin TTFB.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRunHealthAudit}
                        disabled={isRunningAudit}
                        className="px-3.5 py-2 bg-white border border-gray-300 text-black text-xs font-mono uppercase rounded-lg hover:bg-gray-50 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw size={13} className={isRunningAudit ? "animate-spin" : ""} />
                        {isRunningAudit ? "Auditing..." : "Run Audit"}
                      </button>
                    </div>

                    {report ? (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-3 rounded-lg bg-gray-50 border border-gray-200 text-xs font-mono">
                          <span>
                            Audit Score: <strong className="text-sm">{report.score}/100</strong>
                          </span>
                          <span>
                            SSL Cert:{" "}
                            <strong>
                              {typeof report.sslDaysUntilExpiry === "number"
                                ? `${report.sslDaysUntilExpiry} days left`
                                : "N/A"}
                            </strong>
                          </span>
                        </div>

                        <div className="grid sm:grid-cols-2 gap-2.5">
                          {report.checks.map((c, idx) => (
                            <div
                              key={idx}
                              className={`p-3 rounded-lg border text-xs min-w-0 ${SEVERITY_COLORS[c.severity]}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold mb-1">
                                <span className="break-words min-w-0">{c.name}</span>
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-mono rounded shrink-0 ${
                                    c.passed
                                      ? "bg-emerald-100 text-emerald-700"
                                      : "bg-red-100 text-red-700"
                                  }`}
                                >
                                  {c.passed ? "OK" : "ISSUE"}
                                </span>
                              </div>
                              <p className="opacity-90 leading-snug break-words">{c.message}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs font-mono text-gray-400">
                        Click &quot;Run Audit&quot; to inspect TLS certificate expiry, HTTP/2+, compression, and origin TTFB.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
