/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSession, signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import GlobalLoader from "@/components/GlobalLoader";
import {
  ShieldCheck,
  Clock,
  CheckCircle2,
  XCircle,
  KeyRound,
  User,
  Send,
  RefreshCw,
  AlertTriangle,
  Link2,
  Unlink,
} from "lucide-react";

type AccessRequestRecord = {
  _id: string;
  requesterEmail: string;
  requesterUsername?: string;
  requesterName?: string;
  requestedDurationHours: number;
  approvedDurationHours?: number;
  reason: string;
  targetRepoHint?: string;
  status: "pending" | "approved" | "rejected" | "revoked";
  reviewedByEmail?: string;
  reviewNote?: string;
  approvedAt?: string;
  expiresAt?: string;
  createdAt?: string;
};

type CentralTokenStatus = {
  configured: boolean;
  source: "github-app" | "admin-vault" | "env-pat" | "unconfigured";
  autoRefreshSupported: boolean;
  vaultLinkedAt?: string;
  vaultLinkedBy?: string;
};

type ProfileApiData = {
  profile: {
    name: string;
    email: string;
    username: string;
    image: string;
    hasWorkflowScope: boolean;
  };
  isAdmin: boolean;
  hasActiveGrant: boolean;
  activeGrant: {
    _id: string;
    approvedDurationHours: number;
    approvedAt?: string;
    expiresAt: string;
    reviewedByEmail?: string;
    reviewNote?: string;
  } | null;
  myRequests: AccessRequestRecord[];
  adminQueue?: AccessRequestRecord[];
  centralTokenStatus?: CentralTokenStatus | null;
};

function formatRemaining(expiresIso: string): string {
  const diffMs = new Date(expiresIso).getTime() - Date.now();
  if (diffMs <= 0) return "Expired";
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h left`;
  }
  return `${hrs}h ${mins}m left`;
}

export default function ProfilePage() {
  const { status } = useSession();
  const router = useRouter();

  const [data, setData] = useState<ProfileApiData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [durationHours, setDurationHours] = useState<number>(72);
  const [reason, setReason] = useState("");
  const [targetRepoHint, setTargetRepoHint] = useState("");
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);

  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [adminDurations, setAdminDurations] = useState<Record<string, number>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/");
    }
  }, [status, router]);

  const loadProfileData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/profile/central-access", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to load profile");
      }
      setData(json as ProfileApiData);
    } catch (err: any) {
      setError(err?.message || "Unable to fetch profile details");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "authenticated") {
      loadProfileData();
    }
  }, [status, loadProfileData]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setIsSubmittingRequest(true);
    try {
      const res = await fetch("/api/profile/central-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          durationHours,
          reason,
          targetRepoHint,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to submit access request");
      }
      setReason("");
      setTargetRepoHint("");
      setNotice("Central Runner access request submitted for team review.");
      await loadProfileData();
    } catch (err: any) {
      setError(err?.message || "Failed to submit access request");
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const handleAdminReview = async (
    requestId: string,
    action: "approve" | "reject" | "revoke",
    defaultHours: number
  ) => {
    setError(null);
    setNotice(null);
    setBusyActionId(requestId);
    try {
      const res = await fetch("/api/profile/central-access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          requestId,
          approvedDurationHours: adminDurations[requestId] || defaultHours,
          reviewNote: adminNotes[requestId] || "",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `Failed to ${action} request`);
      }
      setNotice(`Request ${action}d successfully.`);
      await loadProfileData();
    } catch (err: any) {
      setError(err?.message || "Review action failed");
    } finally {
      setBusyActionId(null);
    }
  };

  const handleVaultAction = async (action: "link-admin-vault" | "unlink-admin-vault") => {
    setError(null);
    setNotice(null);
    setBusyActionId(action);
    try {
      const res = await fetch("/api/profile/central-access", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to update central runner vault");
      }
      setNotice(
        action === "link-admin-vault"
          ? "Encrypted Admin Session Vault linked cleanly."
          : "Encrypted Admin Session Vault cleared."
      );
      await loadProfileData();
    } catch (err: any) {
      setError(err?.message || "Vault action failed");
    } finally {
      setBusyActionId(null);
    }
  };

  if (status === "loading" || (status === "authenticated" && isLoading && !data)) {
    return (
      <div className="min-h-dvh w-full bg-gray-50 flex items-center justify-center pl-12 sm:pl-16 lg:pl-18">
        <GlobalLoader />
      </div>
    );
  }

  const profile = data?.profile;
  const hasPending = Boolean(data?.myRequests?.some((r) => r.status === "pending"));

  return (
    <div className="min-h-dvh w-full bg-gray-50 text-gray-900 font-sans pl-12 sm:pl-16 lg:pl-18">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold font-orbitron tracking-tight text-gray-900 flex items-center gap-2.5 sm:gap-3">
              <User className="w-6 h-6 sm:w-7 sm:h-7 shrink-0" />
              <span>Profile &amp; Runner Access</span>
            </h1>
            <p className="mt-1 text-sm text-gray-500">
              Manage your GitHub personal-account runner credentials and Central Runner access requests
            </p>
          </div>
          <button
            type="button"
            onClick={loadProfileData}
            disabled={isLoading}
            className="px-4 py-2 min-h-10 bg-black text-white text-xs font-mono uppercase tracking-wider rounded-lg hover:bg-zinc-800 disabled:opacity-50 transition-colors flex items-center gap-2 cursor-pointer self-start"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs font-mono text-red-700 flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span className="break-words min-w-0">{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-mono text-emerald-800 flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span className="break-words min-w-0">{notice}</span>
          </div>
        )}

        {/* Account & Personal Runner Card */}
        <section className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-5 sm:gap-6">
          <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
            {profile?.image ? (
              <Image
                src={profile.image}
                alt={profile.name || "Avatar"}
                width={56}
                height={56}
                className="rounded-xl border border-gray-200 shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
                <User className="w-6 h-6 text-gray-500" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-gray-900 truncate">{profile?.name || "GitHub User"}</h2>
                {data?.isAdmin && (
                  <span className="px-2 py-0.5 text-[10px] font-mono uppercase bg-zinc-900 text-white rounded">
                    DriftSeek Team / Admin
                  </span>
                )}
              </div>
              <p className="text-xs font-mono text-gray-500 truncate">{profile?.email}</p>
              {profile?.username && (
                <p className="text-xs font-mono text-gray-400 truncate">@{profile.username}</p>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 shrink-0 max-w-full">
            {profile?.hasWorkflowScope ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-mono text-emerald-800">
                <ShieldCheck size={14} className="shrink-0" /> Personal Runner OAuth Ready
              </span>
            ) : (
              <button
                type="button"
                onClick={() => signIn("github")}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-mono uppercase tracking-wider cursor-pointer"
              >
                <KeyRound size={14} className="shrink-0" /> Reconnect GitHub (`workflow` scope)
              </button>
            )}
          </div>
        </section>

        {/* User Central Runner Access Request + Status */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
          <section className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-orbitron font-bold text-gray-900">
                Central Runner Access
              </h2>
              {data?.hasActiveGrant ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                  <CheckCircle2 size={12} />{" "}
                  {data.activeGrant ? formatRemaining(data.activeGrant.expiresAt) : "Admin Unlimited"}
                </span>
              ) : hasPending ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded-full bg-amber-100 text-amber-800 font-semibold">
                  <Clock size={12} /> Pending Team Review
                </span>
              ) : (
                <span className="px-2.5 py-1 text-[11px] font-mono rounded-full bg-gray-100 text-gray-600">
                  Personal Account Default
                </span>
              )}
            </div>

            <p className="text-xs text-gray-600 leading-relaxed">
              By default, A/B tests execute inside your <strong>own GitHub account</strong> using your own GitHub Actions quota and OIDC verification. If you need temporary access to DriftSeek&apos;s shared Central Runner, submit a timed access request below for team review.
            </p>

            {data?.activeGrant && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-mono text-emerald-900 space-y-1">
                <p className="font-bold">
                  Approved for {data.activeGrant.approvedDurationHours} hours (
                  {formatRemaining(data.activeGrant.expiresAt)})
                </p>
                <p className="text-[11px]">
                  Expires: {new Date(data.activeGrant.expiresAt).toLocaleString()}
                </p>
                {data.activeGrant.reviewNote && (
                  <p className="text-[11px] break-words">Reviewer note: {data.activeGrant.reviewNote}</p>
                )}
              </div>
            )}

            <form onSubmit={handleSubmitRequest} className="space-y-3 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-gray-500 mb-1">
                    Requested Duration
                  </label>
                  <select
                    aria-label="Requested Duration"
                    value={durationHours}
                    onChange={(e) => setDurationHours(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg bg-white text-black"
                  >
                    <option value={24}>24 Hours (1 Day)</option>
                    <option value={72}>72 Hours (3 Days)</option>
                    <option value={168}>168 Hours (7 Days)</option>
                    <option value={336}>336 Hours (14 Days)</option>
                    <option value={720}>720 Hours (30 Days Max)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-gray-500 mb-1">
                    Target Repo (Optional)
                  </label>
                  <input
                    type="text"
                    value={targetRepoHint}
                    onChange={(e) => setTargetRepoHint(e.target.value)}
                    placeholder="e.g. owner/my-repo"
                    className="w-full px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg bg-white text-black"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-mono uppercase text-gray-500 mb-1">
                  Reason / Use Case
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Briefly explain why you need Central Runner access..."
                  className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg bg-white text-black"
                />
              </div>

              <button
                type="submit"
                disabled={isSubmittingRequest || hasPending}
                className="px-4 py-2.5 bg-black hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider rounded-lg inline-flex items-center gap-2 cursor-pointer"
              >
                <Send size={13} />
                {hasPending
                  ? "Request Pending Review"
                  : isSubmittingRequest
                    ? "Submitting..."
                    : "Request Central Access"}
              </button>
            </form>
          </section>

          {/* My Access Request History */}
          <section className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col min-w-0">
            <h2 className="text-base font-orbitron font-bold text-gray-900 mb-3">
              Your Access Request History
            </h2>
            {!data?.myRequests?.length ? (
              <div className="flex-1 flex flex-col items-center justify-center py-10 text-gray-400 text-xs font-mono">
                <Clock className="w-8 h-8 mb-2 opacity-40" />
                No Central Runner requests submitted yet.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1 scrollbtn">
                {data.myRequests.map((req) => (
                  <div key={req._id} className="p-3 rounded-xl border border-gray-200 bg-gray-50/70 space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-gray-900 break-words min-w-0">
                        {req.approvedDurationHours || req.requestedDurationHours}h requested
                        {req.targetRepoHint ? ` • ${req.targetRepoHint}` : ""}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded-full font-bold shrink-0 ${
                          req.status === "approved"
                            ? "bg-emerald-100 text-emerald-700"
                            : req.status === "pending"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-red-100 text-red-700"
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 break-words">{req.reason}</p>
                    <div className="text-[10px] font-mono text-gray-400 flex flex-wrap gap-3">
                      {req.createdAt && <span>Submitted: {new Date(req.createdAt).toLocaleString()}</span>}
                      {req.expiresAt && <span>Expires: {new Date(req.expiresAt).toLocaleString()}</span>}
                    </div>
                    {req.reviewNote && (
                      <p className="text-[11px] font-mono text-gray-700 break-words">Note: {req.reviewNote}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Admin Review Queue & Auto-Rotating Token Vault */}
        {data?.isAdmin && (
          <div className="space-y-6 pt-2">
            <section className="bg-white border border-gray-300 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-orbitron font-bold text-gray-900 flex items-center gap-2">
                    <KeyRound size={18} className="shrink-0" />
                    <span>Central Runner Token Vault (Admin Only)</span>
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Auto-rotates via GitHub App (1h tokens) when configured, or uses your AES-256-GCM encrypted Admin OAuth session vault cleanly without manual PAT pasting.
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 text-xs font-mono rounded-full shrink-0 self-start sm:self-auto ${
                    data.centralTokenStatus?.configured
                      ? "bg-emerald-100 text-emerald-800 font-semibold"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  Source: {data.centralTokenStatus?.source || "unconfigured"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleVaultAction("link-admin-vault")}
                  disabled={busyActionId === "link-admin-vault"}
                  className="px-4 py-2 min-h-10 bg-black hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-mono uppercase tracking-wider rounded-lg inline-flex items-center gap-2 cursor-pointer"
                >
                  <Link2 size={14} className="shrink-0" />
                  {busyActionId === "link-admin-vault"
                    ? "Linking..."
                    : "Auto-Link Current Admin Session"}
                </button>
                {data.centralTokenStatus?.source === "admin-vault" && (
                  <button
                    type="button"
                    onClick={() => handleVaultAction("unlink-admin-vault")}
                    disabled={busyActionId === "unlink-admin-vault"}
                    className="px-4 py-2 min-h-10 bg-gray-100 hover:bg-gray-200 text-red-700 text-xs font-mono uppercase tracking-wider rounded-lg inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Unlink size={14} className="shrink-0" /> Unlink Vault
                  </button>
                )}
                {data.centralTokenStatus?.vaultLinkedAt && (
                  <span className="text-[11px] font-mono text-gray-500 break-words">
                    Linked by {data.centralTokenStatus.vaultLinkedBy} on{" "}
                    {new Date(data.centralTokenStatus.vaultLinkedAt).toLocaleString()}
                  </span>
                )}
              </div>
            </section>

            <section className="bg-white border border-gray-300 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
              <h2 className="text-base font-orbitron font-bold text-gray-900">
                Team Review Queue — Central Runner Requests ({data.adminQueue?.length || 0})
              </h2>
              {!data.adminQueue?.length ? (
                <p className="text-xs font-mono text-gray-400">No requests in queue.</p>
              ) : (
                <div className="space-y-3">
                  {data.adminQueue.map((req) => {
                    const isExpired =
                      req.status === "approved" &&
                      req.expiresAt &&
                      new Date(req.expiresAt).getTime() <= Date.now();
                    return (
                      <div
                        key={req._id}
                        className={`p-3.5 sm:p-4 rounded-xl border space-y-3 ${
                          req.status === "pending"
                            ? "border-amber-300 bg-amber-50/40"
                            : "border-gray-200 bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-bold text-gray-900 break-words">
                              {req.requesterName || req.requesterEmail}{" "}
                              {req.requesterUsername && (
                                <span className="font-mono text-xs text-gray-500">
                                  (@{req.requesterUsername})
                                </span>
                              )}
                            </p>
                            <p className="text-xs font-mono text-gray-500 break-all">{req.requesterEmail}</p>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 text-[10px] font-mono uppercase rounded-full font-bold shrink-0 ${
                              req.status === "pending"
                                ? "bg-amber-100 text-amber-800"
                                : req.status === "approved" && !isExpired
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-red-100 text-red-700"
                            }`}
                          >
                            {isExpired ? "expired" : req.status}
                          </span>
                        </div>

                        <div className="text-xs text-gray-700 space-y-1 break-words">
                          <p>
                            <strong>Requested:</strong> {req.requestedDurationHours}h
                            {req.targetRepoHint ? ` • Repo: ${req.targetRepoHint}` : ""}
                          </p>
                          <p>
                            <strong>Reason:</strong> {req.reason}
                          </p>
                          {req.expiresAt && (
                            <p className="text-[11px] font-mono text-gray-500">
                              Window ends: {new Date(req.expiresAt).toLocaleString()}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
                          {req.status === "pending" && (
                            <>
                              <label className="text-[11px] font-mono text-gray-500 flex items-center gap-1">
                                Hours:
                                <input
                                  type="number"
                                  min={1}
                                  max={720}
                                  value={adminDurations[req._id] ?? req.requestedDurationHours}
                                  onChange={(e) =>
                                    setAdminDurations((prev) => ({
                                      ...prev,
                                      [req._id]: Number(e.target.value),
                                    }))
                                  }
                                  className="w-20 px-2 py-1.5 border border-gray-200 rounded bg-white text-black text-xs"
                                />
                              </label>
                              <input
                                type="text"
                                placeholder="Optional review note..."
                                value={adminNotes[req._id] || ""}
                                onChange={(e) =>
                                  setAdminNotes((prev) => ({ ...prev, [req._id]: e.target.value }))
                                }
                                className="w-full sm:w-auto sm:flex-1 min-w-0 px-2.5 py-1.5 border border-gray-200 rounded bg-white text-black text-xs font-mono"
                              />
                              <button
                                type="button"
                                disabled={busyActionId === req._id}
                                onClick={() =>
                                  handleAdminReview(req._id, "approve", req.requestedDurationHours)
                                }
                                className="px-3 py-2 min-h-9 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-mono rounded inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 size={13} /> Approve
                              </button>
                              <button
                                type="button"
                                disabled={busyActionId === req._id}
                                onClick={() =>
                                  handleAdminReview(req._id, "reject", req.requestedDurationHours)
                                }
                                className="px-3 py-2 min-h-9 bg-red-600 hover:bg-red-700 text-white text-xs font-mono rounded inline-flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle size={13} /> Reject
                              </button>
                            </>
                          )}
                          {req.status === "approved" && !isExpired && (
                            <button
                              type="button"
                              disabled={busyActionId === req._id}
                              onClick={() =>
                                handleAdminReview(req._id, "revoke", req.requestedDurationHours)
                              }
                              className="px-3 py-2 min-h-9 bg-red-50 border border-red-200 hover:bg-red-100 text-red-700 text-xs font-mono rounded inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle size={13} /> Revoke Access Now
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
