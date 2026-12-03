"use client";

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { signIn } from 'next-auth/react';
import { GitFork, Star, Lock, X, GitBranch, Play, RefreshCw, Sliders, Plus, Trash2, Shield, Sparkles, Layers, GitPullRequest, CheckCircle2, ExternalLink } from 'lucide-react';
import type { ABPlatformOption, RepoInspectResult } from '@/lib/abtest/repoInspector';

export interface GitHubRepo {
  id: number;
  name: string;
  owner: { login: string };
  html_url: string;
  private: boolean;
  stargazers_count: number;
  forks_count: number;
}

export interface RuntimeEnvVar {
  key: string;
  value: string;
}

export interface ABTestTriggerOptions {
  gateMode: 'regression-guard' | 'strict-speedup';
  platform?: ABPlatformOption;
  testPath?: string;
  port?: number;
  buildCommand?: string;
  startCommand?: string;
  runtimeEnv?: RuntimeEnvVar[];
}

interface GitHubBranch {
  name: string;
}

interface GithubRepoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRunTest: (
    githubUrl: string,
    branches: string[],
    options?: ABTestTriggerOptions
  ) => Promise<void> | void;
  repos: GitHubRepo[];
  isLoading: boolean;
  error?: string | null;
}

export default function GithubRepoModal({
  isOpen,
  onClose,
  onRunTest,
  repos,
  isLoading,
  error,
}: GithubRepoModalProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [branchSearch, setBranchSearch] = useState('');
  const [selectedRepoRef, setSelectedRepoRef] = useState<GitHubRepo | null>(null);
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [isLoadingBranches, setIsLoadingBranches] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [gateMode, setGateMode] = useState<'regression-guard' | 'strict-speedup'>('regression-guard');
  const [platform, setPlatform] = useState<ABPlatformOption>('auto');
  const [inspectResult, setInspectResult] = useState<RepoInspectResult | null>(null);
  const [workflowInstalled, setWorkflowInstalled] = useState<boolean | null>(null);
  const [hasCentralAccess, setHasCentralAccess] = useState(false);
  const [isSettingUpWorkflow, setIsSettingUpWorkflow] = useState(false);
  const [setupPrUrl, setSetupPrUrl] = useState<string | null>(null);
  const [needsWorkflowScope, setNeedsWorkflowScope] = useState(false);
  const [isInspecting, setIsInspecting] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testPath, setTestPath] = useState('auto');
  const [portInput, setPortInput] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [startCommand, setStartCommand] = useState('');
  const [runtimeEnv, setRuntimeEnv] = useState<RuntimeEnvVar[]>([]);

  const backdropPointerDownRef = useRef(false);
  const branchFetchAbortRef = useRef<AbortController | null>(null);
  const inspectAbortRef = useRef<AbortController | null>(null);
  const manualPlatformPickedRef = useRef(false);
  const inspectCacheRef = useRef<
    Map<
      string,
      {
        parsed: RepoInspectResult;
        workflowInstalled: boolean | null;
        hasCentralAccess: boolean;
      }
    >
  >(new Map());

  useEffect(() => {
    if (!isOpen) {
      branchFetchAbortRef.current?.abort();
      inspectAbortRef.current?.abort();
      manualPlatformPickedRef.current = false;
      setSearchTerm('');
      setBranchSearch('');
      setSelectedRepoRef(null);
      setBranches([]);
      setBranchError(null);
      setSelectedBranches([]);
      setIsSubmitting(false);
      setGateMode('regression-guard');
      setPlatform('auto');
      setInspectResult(null);
      setWorkflowInstalled(null);
      setHasCentralAccess(false);
      setSetupPrUrl(null);
      setNeedsWorkflowScope(false);
      setIsInspecting(false);
      setShowAdvanced(false);
      setTestPath('auto');
      setPortInput('');
      setBuildCommand('');
      setStartCommand('');
      setRuntimeEnv([]);
    }
  }, [isOpen]);

  const baselineBranchForInspect = selectedBranches[0] || '';
  useEffect(() => {
    if (!isOpen || !selectedRepoRef || !baselineBranchForInspect) {
      setInspectResult(null);
      return;
    }

    const cacheKey = `${selectedRepoRef.owner.login}/${selectedRepoRef.name}@${baselineBranchForInspect}`;
    const cached = inspectCacheRef.current.get(cacheKey);
    if (cached) {
      setInspectResult(cached.parsed);
      setWorkflowInstalled(cached.workflowInstalled);
      setHasCentralAccess(cached.hasCentralAccess);
      if (!manualPlatformPickedRef.current && cached.parsed.recommendedPlatform) {
        setPlatform(cached.parsed.recommendedPlatform);
      }
      return;
    }

    inspectAbortRef.current?.abort();
    const controller = new AbortController();
    inspectAbortRef.current = controller;
    setIsInspecting(true);

    fetch(
      `/api/abtest/inspect?owner=${encodeURIComponent(selectedRepoRef.owner.login)}&repo=${encodeURIComponent(selectedRepoRef.name)}&branch=${encodeURIComponent(baselineBranchForInspect)}`,
      { signal: controller.signal, cache: 'no-store' }
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data || !data.success || inspectAbortRef.current !== controller) return;
        const parsed: RepoInspectResult = {
          recommendedPlatform: data.recommendedPlatform || 'auto',
          summary: data.summary || '',
          detectedFolders: Array.isArray(data.detectedFolders) ? data.detectedFolders : [],
          targets: Array.isArray(data.targets) ? data.targets : [],
        };
        const wfInstalled =
          typeof data.workflowInstalled === 'boolean' ? data.workflowInstalled : null;
        const centralAllowed = Boolean(data.hasCentralAccess);
        inspectCacheRef.current.set(cacheKey, {
          parsed,
          workflowInstalled: wfInstalled,
          hasCentralAccess: centralAllowed,
        });
        setInspectResult(parsed);
        setWorkflowInstalled(wfInstalled);
        setHasCentralAccess(centralAllowed);
        if (!manualPlatformPickedRef.current && parsed.recommendedPlatform) {
          setPlatform(parsed.recommendedPlatform);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
      })
      .finally(() => {
        if (inspectAbortRef.current === controller) {
          setIsInspecting(false);
        }
      });
  }, [isOpen, selectedRepoRef, baselineBranchForInspect]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const loadBranchesForRepo = async (repo: GitHubRepo) => {
    branchFetchAbortRef.current?.abort();
    const controller = new AbortController();
    branchFetchAbortRef.current = controller;

    setBranches([]);
    setBranchError(null);
    setSelectedBranches([]);
    setBranchSearch('');
    setIsLoadingBranches(true);

    try {
      const res = await fetch(
        `/api/gitbranch?owner=${encodeURIComponent(repo.owner.login)}&repo=${encodeURIComponent(repo.name)}`,
        { signal: controller.signal, cache: 'no-store' }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Failed to fetch branches (${res.status})`);
      }
      const list = Array.isArray(data) ? (data as GitHubBranch[]) : [];
      setBranches(list);
      if (list.length === 0) {
        setBranchError('No branches found for this repository.');
      } else if (list.length === 1) {
        setSelectedBranches([list[0].name]);
        setBranchError('Repository must have at least 2 branches for A/B comparison.');
      } else {
        setSelectedBranches([list[0].name, list[1].name]);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setBranchError(err instanceof Error ? err.message : 'Unable to fetch branches');
    } finally {
      if (branchFetchAbortRef.current === controller) {
        setIsLoadingBranches(false);
      }
    }
  };

  const handleRepoSelect = (repo: GitHubRepo) => {
    manualPlatformPickedRef.current = false;
    setPlatform('auto');
    setInspectResult(null);
    setSelectedRepoRef(repo);
    loadBranchesForRepo(repo);
  };

  const handleOpenSetupPr = async () => {
    if (!selectedRepoRef) return;
    setIsSettingUpWorkflow(true);
    setBranchError(null);
    setNeedsWorkflowScope(false);
    try {
      const res = await fetch('/api/abtest/setup-workflow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: selectedRepoRef.owner.login,
          repo: selectedRepoRef.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data?.needsWorkflowScope) setNeedsWorkflowScope(true);
        throw new Error(data?.error || 'Failed to create workflow setup PR');
      }
      if (data?.alreadyInstalled) {
        setWorkflowInstalled(true);
      } else if (data?.prUrl) {
        setSetupPrUrl(data.prUrl);
      }
    } catch (err) {
      setBranchError(err instanceof Error ? err.message : 'Unable to open setup PR');
    } finally {
      setIsSettingUpWorkflow(false);
    }
  };

  const returnToRepoList = () => {
    branchFetchAbortRef.current?.abort();
    inspectAbortRef.current?.abort();
    manualPlatformPickedRef.current = false;
    setSelectedRepoRef(null);
    setBranches([]);
    setBranchError(null);
    setSelectedBranches([]);
    setBranchSearch('');
    setInspectResult(null);
    setWorkflowInstalled(null);
    setHasCentralAccess(false);
    setSetupPrUrl(null);
    setNeedsWorkflowScope(false);
    setPlatform('auto');
  };

  const handleBranchClick = (branchName: string) => {
    setBranchError(null);
    setSelectedBranches((prev) => {
      if (prev.includes(branchName)) {
        return prev.filter((b) => b !== branchName);
      }
      if (prev.length < 2) {
        return [...prev, branchName];
      }
      // Replace the candidate branch when 2 are already selected
      return [prev[0], branchName];
    });
  };

  const handleStartTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepoRef) return;
    if (selectedBranches.length !== 2) {
      setBranchError('Select 2 branches (Baseline A and Candidate B) to run the A/B test.');
      return;
    }

    const parsedPort = portInput.trim() ? Number(portInput.trim()) : undefined;
    if (
      parsedPort !== undefined &&
      (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535)
    ) {
      setBranchError('Port must be an integer between 1 and 65535.');
      return;
    }

    const cleanedEnv = runtimeEnv
      .map((row) => ({ key: row.key.trim(), value: row.value }))
      .filter((row) => row.key.length > 0);

    for (const row of cleanedEnv) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(row.key)) {
        setBranchError(`Invalid env var name "${row.key}". Use letters, numbers, and underscores only.`);
        return;
      }
    }

    setIsSubmitting(true);
    setBranchError(null);
    try {
      await onRunTest(selectedRepoRef.html_url, selectedBranches, {
        gateMode,
        platform,
        testPath: testPath.trim() && testPath.trim() !== 'auto' ? testPath.trim() : undefined,
        port: parsedPort,
        buildCommand: buildCommand.trim() || undefined,
        startCommand: startCommand.trim() || undefined,
        runtimeEnv: cleanedEnv.length > 0 ? cleanedEnv : undefined,
      });
    } catch (err) {
      setBranchError(err instanceof Error ? err.message : 'Failed to start A/B test');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredRepos = repos.filter((repo) =>
    repo.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredBranches = branches.filter((b) =>
    b.name.toLowerCase().includes(branchSearch.toLowerCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50"
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        if (backdropPointerDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropPointerDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="github-repo-modal-title"
        className="relative bg-white border border-gray-200 p-4 sm:p-6 rounded-xl w-full max-w-xl shadow-xl font-sans text-black flex flex-col max-h-[92dvh] [transform:translateZ(0)]"
      >
        <div className="flex justify-between items-center gap-2 mb-3 sm:mb-4 border-b border-gray-100 pb-3 sm:pb-4 shrink-0">
          <div className="min-w-0 flex-1">
            <h2
              id="github-repo-modal-title"
              className="text-lg sm:text-xl font-bold font-orbitron tracking-wide text-black truncate"
            >
              {selectedRepoRef ? `Select Branches: ${selectedRepoRef.name}` : 'Select Repository'}
            </h2>
            {selectedRepoRef && (
              <p className="text-xs font-mono text-gray-500 mt-1 truncate">
                {selectedRepoRef.owner.login}/{selectedRepoRef.name}{' '}
                {selectedRepoRef.private ? '(private — requires repo workflow)' : '(public sandbox)'}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close repository dialog"
            onClick={onClose}
            className="p-2 min-w-9 min-h-9 flex items-center justify-center text-gray-400 hover:text-black hover:bg-gray-100 rounded-md transition-all cursor-pointer shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {selectedRepoRef ? (
          <form onSubmit={handleStartTest} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain will-change-scroll pr-1 space-y-3 scrollbtn">
              {workflowInstalled === true ? (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] font-mono text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                  <span>
                    Personal Account Runner ready (<code>.github/workflows/driftseek-ab.yml</code> detected). Zero shared secrets needed (OIDC).
                  </span>
                </div>
              ) : workflowInstalled === false ? (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-950 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold">
                      Personal Account Workflow Not Installed Yet
                    </span>
                    {hasCentralAccess && (
                      <span className="px-2 py-0.5 text-[10px] font-mono bg-blue-100 text-blue-800 rounded">
                        Approved Central Access Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-amber-900 leading-snug">
                    Runs inside your own GitHub account using your quota &amp; OIDC auth.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenSetupPr}
                      disabled={isSettingUpWorkflow}
                      className="px-3 py-1.5 bg-black hover:bg-zinc-800 disabled:opacity-50 text-white text-[10px] font-mono uppercase rounded inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <GitPullRequest size={12} />
                      {isSettingUpWorkflow ? 'Creating PR...' : '1-Click Open Setup PR'}
                    </button>
                    {needsWorkflowScope && (
                      <button
                        type="button"
                        onClick={() => signIn('github')}
                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-mono uppercase rounded cursor-pointer"
                      >
                        Reconnect GitHub (workflow scope)
                      </button>
                    )}
                    {setupPrUrl && (
                      <a
                        href={setupPrUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1.5 bg-emerald-600 text-white text-[10px] font-mono uppercase rounded inline-flex items-center gap-1 hover:bg-emerald-700"
                      >
                        Merge Setup PR <ExternalLink size={11} />
                      </a>
                    )}
                    {!hasCentralAccess && (
                      <Link
                        href="/profile"
                        onClick={onClose}
                        className="text-[11px] font-mono underline text-amber-900 hover:text-black"
                      >
                        Or Request Central Runner Access
                      </Link>
                    )}
                  </div>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-gray-600">
                  Click 2 branches below to compare ({selectedBranches.length}/2 selected).
                </p>
                <button
                  type="button"
                  onClick={() => loadBranchesForRepo(selectedRepoRef)}
                  disabled={isLoadingBranches}
                  className="text-xs font-mono text-gray-600 hover:text-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={12} className={isLoadingBranches ? 'animate-spin' : ''} />
                  Refresh
                </button>
              </div>

              {selectedBranches.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 min-w-0">
                    <span className="block text-[10px] font-mono uppercase text-blue-600">
                      Branch A (Baseline)
                    </span>
                    <span className="block text-xs font-mono font-bold text-black truncate">
                      {selectedBranches[0] || 'Not selected'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 min-w-0">
                    <span className="block text-[10px] font-mono uppercase text-emerald-600">
                      Branch B (Candidate)
                    </span>
                    <span className="block text-xs font-mono font-bold text-black truncate">
                      {selectedBranches[1] || 'Click a 2nd branch'}
                    </span>
                  </div>
                </div>
              )}

              {branchError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-mono text-red-700 break-words">
                  {branchError}
                </div>
              )}

              {branches.length > 5 && (
                <input
                  type="text"
                  aria-label="Filter branches"
                  placeholder="Filter branches..."
                  value={branchSearch}
                  onChange={(e) => setBranchSearch(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none text-black bg-white"
                />
              )}

              <div className="max-h-44 sm:max-h-52 min-h-[100px] overflow-y-auto will-change-scroll space-y-2 pr-1 scrollbtn">
                {isLoadingBranches ? (
                  <div className="flex flex-col items-center justify-center py-10 text-gray-500">
                    <div className="w-8 h-8 border-4 border-black border-t-transparent rounded-full animate-spin mb-3" />
                    <span className="text-xs font-mono uppercase tracking-wider">Loading branches...</span>
                  </div>
                ) : filteredBranches.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-8 text-gray-500 border-2 border-dashed border-gray-200 rounded-lg">
                    <GitBranch className="w-8 h-8 mb-2 opacity-50" />
                    <p className="text-sm">No branches available</p>
                  </div>
                ) : (
                  filteredBranches.map((branch) => {
                    const idx = selectedBranches.indexOf(branch.name);
                    const isBaseline = idx === 0;
                    const isCandidate = idx === 1;
                    const isSelected = idx !== -1;

                    return (
                      <button
                        type="button"
                        key={branch.name}
                        onClick={() => handleBranchClick(branch.name)}
                        className={`w-full p-2.5 border rounded-lg transition-colors text-left flex items-center justify-between gap-2 cursor-pointer [content-visibility:auto] [contain-intrinsic-size:44px] ${
                          isSelected
                            ? 'border-black bg-zinc-50 font-semibold'
                            : 'border-gray-200 hover:border-gray-400 bg-white'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <GitBranch
                            size={15}
                            className={isSelected ? 'text-black shrink-0' : 'text-gray-400 shrink-0'}
                          />
                          <span className="font-mono text-sm text-black truncate">{branch.name}</span>
                        </span>
                        {isBaseline && (
                          <span className="px-2 py-0.5 text-[10px] font-mono uppercase bg-blue-100 text-blue-700 rounded shrink-0">
                            Baseline (A)
                          </span>
                        )}
                        {isCandidate && (
                          <span className="px-2 py-0.5 text-[10px] font-mono uppercase bg-emerald-100 text-emerald-700 rounded shrink-0">
                            Candidate (B)
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="pt-3 border-t border-gray-100 space-y-2.5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase text-gray-600 font-semibold">
                      <Layers size={12} /> Target Platform
                    </span>
                    {isInspecting && (
                      <span className="text-[10px] font-mono text-gray-400 animate-pulse">
                        Analyzing repo folders...
                      </span>
                    )}
                  </div>

                  {inspectResult?.summary && (
                    <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-900 flex items-start gap-1.5">
                      <Sparkles size={13} className="text-emerald-600 shrink-0 mt-0.5" />
                      <span>{inspectResult.summary}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'auto', label: 'Auto Detect' },
                        { id: 'web-backend', label: 'Web Backend' },
                        { id: 'web-frontend', label: 'Website / Web' },
                        { id: 'mobile', label: 'Mobile App' },
                        { id: 'desktop', label: 'Desktop App' },
                        { id: 'library', label: 'Library / CLI' },
                      ] as const
                    ).map((opt) => {
                      const detected = inspectResult?.targets.find((t) => t.platform === opt.id);
                      const isRec =
                        opt.id !== 'auto' && inspectResult?.recommendedPlatform === opt.id;
                      const isPicked = platform === opt.id;

                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            manualPlatformPickedRef.current = true;
                            setPlatform(opt.id);
                          }}
                          title={detected?.reason || opt.label}
                          className={`p-2 rounded-lg border text-left transition-colors cursor-pointer min-w-0 ${
                            isPicked
                              ? 'border-black bg-zinc-900 text-white shadow-sm'
                              : detected
                                ? 'border-gray-300 bg-white hover:border-gray-400 text-gray-900'
                                : 'border-gray-200 bg-gray-50/70 hover:border-gray-300 text-gray-600'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 min-w-0">
                            <span className="text-[11px] font-mono font-bold truncate min-w-0">
                              {opt.label}
                            </span>
                            {isRec && (
                              <span
                                className={`px-1.5 py-0.5 text-[9px] font-mono uppercase rounded shrink-0 ${
                                  isPicked
                                    ? 'bg-emerald-500 text-black font-bold'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                Rec
                              </span>
                            )}
                          </div>
                          {detected?.folder && (
                            <span
                              className={`block text-[10px] font-mono truncate mt-0.5 ${
                                isPicked ? 'text-zinc-300' : 'text-gray-400'
                              }`}
                            >
                              {detected.folder}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
                  <span className="text-[11px] font-mono uppercase text-gray-500 shrink-0">Gate:</span>
                  <select
                    aria-label="A/B Gate Mode"
                    value={gateMode}
                    onChange={(e) =>
                      setGateMode(e.target.value as 'regression-guard' | 'strict-speedup')
                    }
                    className="min-w-0 flex-1 sm:flex-initial max-w-full px-2 py-1 text-xs font-mono border border-gray-200 rounded bg-white text-black outline-none"
                  >
                    <option value="regression-guard">Regression Guard (Recommended)</option>
                    <option value="strict-speedup">Strict Speedup (+1% RPS)</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((s) => !s)}
                  className="text-xs font-mono text-gray-600 hover:text-black flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Sliders size={12} />
                  {showAdvanced ? 'Hide' : 'Stack'} Overrides
                </button>
              </div>

              {showAdvanced && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2.5 bg-gray-50 border border-gray-200 rounded-lg text-xs font-mono">
                  <div className="min-w-0">
                    <label className="block text-[10px] text-gray-500 uppercase mb-0.5">
                      Health / Test Path
                    </label>
                    <input
                      type="text"
                      value={testPath}
                      onChange={(e) => setTestPath(e.target.value)}
                      placeholder="auto (/health, /)"
                      className="w-full px-2 py-1.5 border border-gray-200 rounded bg-white text-black"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="block text-[10px] text-gray-500 uppercase mb-0.5">
                      App Port (optional)
                    </label>
                    <input
                      type="text"
                      value={portInput}
                      onChange={(e) => setPortInput(e.target.value)}
                      placeholder="auto-detected"
                      className="w-full px-2 py-1.5 border border-gray-200 rounded bg-white text-black"
                    />
                  </div>
                  <div className="sm:col-span-2 min-w-0">
                    <label className="block text-[10px] text-gray-500 uppercase mb-0.5">
                      Custom Build Command (blank = auto Dockerfile/Node/Python/Go/Rust/Java)
                    </label>
                    <input
                      type="text"
                      value={buildCommand}
                      onChange={(e) => setBuildCommand(e.target.value)}
                      placeholder="auto-detect from repository"
                      className="w-full px-2 py-1.5 border border-gray-200 rounded bg-white text-black"
                    />
                  </div>
                  <div className="sm:col-span-2 min-w-0">
                    <label className="block text-[10px] text-gray-500 uppercase mb-0.5">
                      Custom Start Command (blank = auto-detect)
                    </label>
                    <input
                      type="text"
                      value={startCommand}
                      onChange={(e) => setStartCommand(e.target.value)}
                      placeholder="auto-detect from repository"
                      className="w-full px-2 py-1.5 border border-gray-200 rounded bg-white text-black"
                    />
                  </div>
                  <div className="sm:col-span-2 pt-2 border-t border-gray-200 space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] text-gray-700 uppercase font-bold">
                        <Shield size={11} className="shrink-0" /> Ephemeral Runtime Env / Tokens (Auto-Expiring)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setRuntimeEnv((prev) =>
                            prev.length < 25 ? [...prev, { key: '', value: '' }] : prev
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] bg-black text-white rounded cursor-pointer hover:bg-zinc-800 shrink-0"
                      >
                        <Plus size={10} /> Add Env
                      </button>
                    </div>
                    <p className="text-[10px] text-gray-500 leading-snug">
                      AES-256-GCM encrypted with 15-min TTL, masked in logs, single-use read inside container,
                      and auto-wiped immediately after benchmark completion. Never saved to DB.
                    </p>
                    {runtimeEnv.map((row, idx) => (
                      <div key={idx} className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                        <input
                          type="text"
                          value={row.key}
                          onChange={(e) =>
                            setRuntimeEnv((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                            )
                          }
                          placeholder="KEY (e.g. API_SECRET)"
                          className="w-full sm:w-2/5 min-w-0 px-2 py-1.5 border border-gray-200 rounded bg-white text-black text-[11px]"
                        />
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <input
                            type="password"
                            value={row.value}
                            onChange={(e) =>
                              setRuntimeEnv((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                              )
                            }
                            placeholder="Masked value"
                            className="flex-1 min-w-0 px-2 py-1.5 border border-gray-200 rounded bg-white text-black text-[11px]"
                          />
                          <button
                            type="button"
                            aria-label="Remove environment variable"
                            onClick={() =>
                              setRuntimeEnv((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1.5 text-gray-400 hover:text-red-600 cursor-pointer shrink-0"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-gray-100 flex flex-wrap justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={returnToRepoList}
                className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-black text-xs uppercase tracking-widest transition-colors font-bold rounded-lg cursor-pointer"
              >
                Back to Repos
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-black text-xs uppercase tracking-widest transition-colors font-bold rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isLoadingBranches ||
                    isSubmitting ||
                    selectedBranches.length !== 2 ||
                    (workflowInstalled === false && !hasCentralAccess)
                  }
                  className="px-5 py-2.5 bg-black hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs uppercase tracking-widest transition-colors font-bold rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Play size={14} /> {isSubmitting ? 'Starting...' : 'Run A/B Test'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            {error && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-mono text-red-700 shrink-0">
                {error}
              </div>
            )}

            <label htmlFor="repo-search-input" className="sr-only">
              Search repositories
            </label>
            <input
              id="repo-search-input"
              type="text"
              placeholder="Search repositories..."
              className="w-full mb-4 px-4 py-2 border border-gray-200 rounded-lg outline-none text-black bg-white shrink-0"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />

            {isLoading ? (
              <div className="flex justify-center items-center py-8">
                <div className="w-8 h-8 border-4 border-black border-t-transparent rounded-full animate-spin" />
              </div>
            ) : filteredRepos.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-gray-500 flex-1">
                <GitFork className="w-12 h-12 mb-3 opacity-50" />
                <p className="text-sm">No repositories found</p>
              </div>
            ) : (
              <div className="overflow-y-auto overscroll-contain will-change-scroll space-y-2 pr-2 scrollbtn flex-1">
                {filteredRepos.map((repo) => (
                  <button
                    type="button"
                    key={repo.id}
                    onClick={() => handleRepoSelect(repo)}
                    className="w-full p-3 sm:p-4 border border-gray-200 rounded-lg hover:border-gray-300 hover:bg-gray-50 transition-colors text-left flex items-center justify-between gap-2 cursor-pointer [content-visibility:auto] [contain-intrinsic-size:74px]"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center shrink-0">
                        {repo.private ? (
                          <Lock className="w-5 h-5 text-gray-500" />
                        ) : (
                          <GitFork className="w-5 h-5 text-gray-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium text-gray-900 truncate">{repo.name}</p>
                        <p className="text-xs text-gray-500 truncate">{repo.owner.login}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-gray-400 font-mono shrink-0">
                      <span className="flex items-center gap-1">
                        <Star className="w-3 h-3" /> {repo.stargazers_count}
                      </span>
                      <span className="flex items-center gap-1">
                        <GitFork className="w-3 h-3" /> {repo.forks_count}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
