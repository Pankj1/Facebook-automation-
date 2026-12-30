import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DURATION_OPTIONS,
  NICHE_PRESETS,
  THEME_PRESETS,
  VOICE_OPTIONS,
} from '../data/presets';
import type {
  AutomationConfig,
  PublicAutomationState,
  RunJobStatus,
} from '../../server/automationTypes';
import {
  ALL_MOTIVATIONAL_TOPICS,
  MOTIVATIONAL_CATEGORIES,
} from '../../server/motivationalTopics';
import { readErrorFromResponse, safeFetchJson } from '../utils/safeFetch';

interface AutomationPanelProps {
  onStateChange?: (state: PublicAutomationState) => void;
  externalRefreshKey?: number;
}

export function AutomationPanel({
  onStateChange,
  externalRefreshKey = 0,
}: AutomationPanelProps) {
  const [state, setState] = useState<PublicAutomationState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const [connectMode, setConnectMode] = useState<'token' | 'manual'>('token');
  const [userToken, setUserToken] = useState('');
  const [manualPageId, setManualPageId] = useState('');
  const [manualPageToken, setManualPageToken] = useState('');
  const [newTopic, setNewTopic] = useState('');
  const [copiedCron, setCopiedCron] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [permResults, setPermResults] = useState<
    Array<{
      pageId: string;
      pageName: string;
      tokenType: string;
      canPostReels: boolean;
      missingScopes: string[];
      hint: string;
    }>
  >([]);
  const [lastJob, setLastJob] = useState<RunJobStatus | null>(null);

  const applyState = useCallback(
    (data: PublicAutomationState) => {
      setState(data);
      onStateChange?.(data);
    },
    [onStateChange],
  );

  const loadState = useCallback(
    async (silent = false) => {
      const res = await safeFetchJson<PublicAutomationState>('/api/automation/state', undefined, 25_000);
      if (res.ok && res.data) {
        applyState(res.data);
      } else if (!silent) {
        setBanner({
          type: 'error',
          text: res.error || 'Unable to load growth dashboard.',
        });
      }
      if (!silent) setLoading(false);
    },
    [applyState],
  );

  const fetchRunStatus = useCallback(async () => {
    const res = await safeFetchJson<{
      ok?: boolean;
      isRunning?: boolean;
      job?: RunJobStatus;
      state?: PublicAutomationState;
    }>('/api/automation/run-status', undefined, 20_000);
    if (res.ok && res.data) {
      if (res.data.state) applyState(res.data.state);
      if (res.data.job && res.data.job.status !== 'idle') {
        setLastJob(res.data.job);
      }
      return res.data;
    }
    return null;
  }, [applyState]);

  useEffect(() => {
    loadState(false);
    fetchRunStatus();
    const interval = setInterval(() => {
      loadState(true);
      fetchRunStatus();
    }, 8000);
    return () => clearInterval(interval);
  }, [loadState, fetchRunStatus, externalRefreshKey]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const updateConfig = async (patch: Partial<AutomationConfig>, actionName = 'config') => {
    setBusyAction(actionName);
    setBanner(null);
    try {
      const res = await safeFetchJson<PublicAutomationState>('/api/automation/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not save settings.');
      }
      applyState(res.data);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update settings.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectAllPages = async () => {
    if (!userToken.trim()) {
      setBanner({ type: 'error', text: 'Paste your Facebook Graph API Access Token.' });
      return;
    }
    setBusyAction('connect');
    setBanner(null);
    try {
      const res = await safeFetchJson<PublicAutomationState>('/api/automation/connect-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: userToken.trim() }),
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not connect Facebook pages.');
      }
      applyState(res.data);
      setUserToken('');
      setBanner({
        type: 'success',
        text: `Connected ${res.data.pages.length} Facebook page(s). Tokens are encrypted on the server.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to fetch pages.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectSinglePage = async () => {
    if (!manualPageId.trim() || !manualPageToken.trim()) {
      setBanner({ type: 'error', text: 'Enter both Page ID and Page Access Token.' });
      return;
    }
    setBusyAction('connect');
    setBanner(null);
    try {
      const res = await safeFetchJson<PublicAutomationState>('/api/automation/connect-page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageId: manualPageId.trim(),
          pageAccessToken: manualPageToken.trim(),
        }),
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not verify Facebook page.');
      }
      applyState(res.data);
      setManualPageId('');
      setManualPageToken('');
      setBanner({
        type: 'success',
        text: 'Facebook page connected and encrypted securely.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to connect page.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePage = async (pageId: string, enabled: boolean) => {
    const res = await safeFetchJson<PublicAutomationState>(
      `/api/automation/pages/${encodeURIComponent(pageId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      },
    );
    if (res.ok && res.data) {
      applyState(res.data);
    } else {
      setBanner({ type: 'error', text: res.error || 'Could not update page status.' });
    }
  };

  const handleDeletePage = async (pageId: string) => {
    const res = await safeFetchJson<PublicAutomationState>(
      `/api/automation/pages/${encodeURIComponent(pageId)}`,
      { method: 'DELETE' },
    );
    if (res.ok && res.data) {
      applyState(res.data);
    } else {
      setBanner({ type: 'error', text: res.error || 'Could not disconnect page.' });
    }
  };

  const handleCheckPermissions = async () => {
    setBusyAction('perms');
    setBanner(null);
    try {
      const res = await safeFetchJson<{
        diagnostics?: Array<{
          pageId: string;
          pageName: string;
          tokenType: string;
          canPostReels: boolean;
          missingScopes: string[];
          hint: string;
        }>;
        state?: PublicAutomationState;
      }>('/api/automation/check-permissions', { method: 'POST' });

      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Failed to check Facebook permissions.');
      }
      if (res.data.state) applyState(res.data.state);
      if (Array.isArray(res.data.diagnostics)) {
        setPermResults(res.data.diagnostics);
        const failing = res.data.diagnostics.filter((d) => !d.canPostReels);
        if (failing.length === 0 && res.data.diagnostics.length > 0) {
          setBanner({
            type: 'success',
            text: 'All connected pages have valid Page tokens and Reels publishing permissions!',
          });
        } else if (failing.length > 0) {
          setBanner({
            type: 'error',
            text: `${failing.length} page(s) need updated Facebook permissions to post Reels. Check the page hints below.`,
          });
        }
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to check token permissions.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncInsights = async () => {
    setBusyAction('insights');
    setBanner(null);
    try {
      const res = await safeFetchJson<PublicAutomationState>('/api/automation/sync-insights', {
        method: 'POST',
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not sync insights.');
      }
      applyState(res.data);
      setBanner({
        type: 'success',
        text: `Synced ${res.data.trackedReels.length} reel(s) from your connected Facebook pages.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Insights sync failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshAiStrategy = async () => {
    setBusyAction('strategy');
    setBanner(null);
    try {
      const res = await safeFetchJson<PublicAutomationState>('/api/automation/ai-strategy', {
        method: 'POST',
      });
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Gemini could not build strategy.');
      }
      applyState(res.data);
      setBanner({
        type: 'success',
        text: `Gemini AI decided next Reel topic: "${res.data.aiStrategy?.nextTopic}"`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Strategy analysis failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunNow = async () => {
    setBusyAction('run-now');
    setBanner(null);
    try {
      const startRes = await safeFetchJson<{
        ok?: boolean;
        accepted?: boolean;
        jobId?: string;
        message?: string;
        job?: RunJobStatus;
        state?: PublicAutomationState;
        error?: string;
      }>('/api/automation/run-now', { method: 'POST' }, 30_000);

      if (startRes.data?.state) applyState(startRes.data.state);
      if (startRes.data?.job) setLastJob(startRes.data.job);

      if (!startRes.ok) {
        setBanner({
          type: 'error',
          text: startRes.error || 'Post Now failed to start. Check Activity Log below.',
        });
        return;
      }

      // Poll live backend status until Facebook returns actual per-page publishing results
      let attempts = 0;
      const maxAttempts = 300; // up to ~10 minutes safely without HTTP timeout
      while (attempts < maxAttempts) {
        await new Promise((r) => setTimeout(r, 2000));
        attempts += 1;
        const pollData = await fetchRunStatus();
        if (!pollData?.job) continue;

        const job = pollData.job;
        if (job.status === 'running' || pollData.isRunning) {
          continue;
        }

        const posted = job.pageResults.filter((r) => r.status === 'posted');
        const failed = job.pageResults.filter((r) => r.status === 'failed');

        if (job.status === 'completed' && posted.length > 0) {
          const ids = posted
            .map((r) => `${r.pageName} (FB ID: ${r.reelId || 'n/a'})`)
            .join(', ');
          setBanner({
            type: 'success',
            text: `Facebook confirmed ${posted.length} published Reel(s): ${ids}`,
          });
        } else if (job.status === 'partial') {
          setBanner({
            type: 'error',
            text: `Partial publish — ${posted.length} succeeded, ${failed.length} failed. See actual Facebook API results below.`,
          });
        } else {
          const errSummary =
            failed.length > 0
              ? failed.map((r) => `${r.pageName}: ${r.error}`).join(' | ')
              : job.error || 'Publishing failed. Check Activity Log below.';
          setBanner({
            type: 'error',
            text: `Facebook publish failed — ${errSummary}`,
          });
        }
        return;
      }

      setBanner({
        type: 'error',
        text: 'Still processing in background. Check the Activity Log and Latest Publish Result below.',
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Network error publishing reel.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewMp4 = async () => {
    setBusyAction('preview');
    setBanner(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    try {
      const res = await fetch('/api/automation/preview-mp4', { method: 'POST' });
      if (!res.ok) {
        const msg = await readErrorFromResponse(res, 'Preview render failed');
        throw new Error(msg);
      }
      const blob = await res.blob();
      if (blob.size === 0) {
        throw new Error('Server returned an empty preview video.');
      }
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to render MP4 preview.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegenerateSchedule = async () => {
    setBusyAction('schedule');
    try {
      const res = await safeFetchJson<PublicAutomationState>(
        '/api/automation/regenerate-schedule',
        { method: 'POST' },
      );
      if (res.ok && res.data) {
        applyState(res.data);
      } else {
        setBanner({ type: 'error', text: res.error || 'Could not regenerate schedule.' });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearLogs = async () => {
    const res = await safeFetchJson<PublicAutomationState>('/api/automation/logs', {
      method: 'DELETE',
    });
    if (res.ok && res.data) {
      applyState(res.data);
    } else {
      setBanner({ type: 'error', text: res.error || 'Could not clear logs.' });
    }
  };

  const handleAddTopic = () => {
    const clean = newTopic.trim();
    if (!clean || !state) return;
    updateConfig({ autoTopics: [...state.config.autoTopics, clean] }, 'topics');
    setNewTopic('');
  };

  const handleRemoveTopic = (idx: number) => {
    if (!state) return;
    updateConfig(
      { autoTopics: state.config.autoTopics.filter((_, i) => i !== idx) },
      'topics',
    );
  };

  const handleLoadAllMotivationalTopics = () => {
    if (!state) return;
    const merged = Array.from(new Set([...ALL_MOTIVATIONAL_TOPICS, ...state.config.autoTopics]));
    updateConfig({ autoTopics: merged, topicMode: 'auto' }, 'topics');
    setBanner({
      type: 'success',
      text: `Loaded ${MOTIVATIONAL_CATEGORIES.length} motivational categories (${merged.length} topics) with AI Auto-Select enabled.`,
    });
  };

  const cronEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/automation/tick`
      : '/api/automation/tick';

  const handleCopyCron = async () => {
    try {
      await navigator.clipboard.writeText(cronEndpoint);
      setCopiedCron(true);
      setTimeout(() => setCopiedCron(false), 1800);
    } catch {
      // ignore
    }
  };

  if (loading || !state) {
    return (
      <div className="max-w-5xl mx-auto py-16 flex items-center justify-center gap-2 text-sm text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading Facebook Growth AI...</span>
      </div>
    );
  }

  const { config, pages, todaySlots, logs, trackedReels, aiStrategy } = state;
  const enabledPagesCount = pages.filter((p) => p.enabled).length;
  const totalPlays = trackedReels.reduce((sum, r) => sum + r.plays, 0);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-zinc-800">
        <div>
          <h1 className="text-2xl font-display font-semibold text-zinc-100 tracking-tight">
            Autonomous Facebook Growth AI
          </h1>
          <p className="text-sm text-zinc-400 mt-1 max-w-2xl">
            Reels only. Har connected page ke liye alag-alag, 100% original aur Facebook-safe{' '}
            {config.speed.toFixed(1)}x Reel auto-generate hoti hai — Gemini sabhi{' '}
            {MOTIVATIONAL_CATEGORIES.length} motivational categories se topic auto-select karta hai
            ({enabledPagesCount} active page{enabledPagesCount === 1 ? '' : 's'}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handlePreviewMp4}
            disabled={busyAction !== null}
            className="h-9 px-3.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-xs font-medium text-zinc-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {busyAction === 'preview' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>Preview Reel MP4</span>
          </button>

          <button
            type="button"
            onClick={handleRunNow}
            disabled={busyAction !== null || enabledPagesCount === 0}
            className="h-9 px-4 rounded-md bg-zinc-100 hover:bg-white disabled:opacity-50 text-xs font-semibold text-zinc-950 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {busyAction === 'run-now' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>Post Now</span>
          </button>

          <button
            type="button"
            onClick={() => updateConfig({ enabled: !config.enabled }, 'toggle')}
            disabled={busyAction === 'toggle'}
            className={`h-9 px-4 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              config.enabled
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-red-600 hover:bg-red-500 text-white'
            }`}
          >
            {config.enabled ? 'Auto-Post Active' : 'Enable 24/7 Auto-Post'}
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`rounded-lg px-4 py-3 border flex items-start justify-between gap-3 text-xs ${
            banner.type === 'error'
              ? 'bg-red-950/50 border-red-500/40 text-red-200'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            ) : (
              <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Real Facebook API Publish Result Panel */}
      {lastJob && lastJob.status !== 'idle' && (
        <section className="rounded-xl border border-zinc-800 bg-[#111114] p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/70">
            <div className="flex items-center gap-2">
              {lastJob.status === 'running' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : lastJob.status === 'completed' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-red-400" />
              )}
              <span className="font-semibold text-zinc-100">
                Latest Post Now Result ({lastJob.status})
              </span>
            </div>
            <span className="text-[11px] text-zinc-400">{lastJob.detail}</span>
          </div>

          {lastJob.error && lastJob.pageResults.length === 0 && (
            <p className="text-red-300 break-words">{lastJob.error}</p>
          )}

          {lastJob.pageResults.length > 0 && (
            <ul className="divide-y divide-zinc-800/60">
              {lastJob.pageResults.map((pr) => (
                <li
                  key={`${lastJob.jobId}-${pr.pageId}`}
                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-zinc-100">{pr.pageName}</span>
                    {pr.topicUsed && (
                      <span className="text-zinc-500 ml-2 truncate">
                        · {pr.topicUsed}
                      </span>
                    )}
                  </div>
                  {pr.status === 'posted' ? (
                    <span className="text-emerald-400 font-mono-tabular shrink-0">
                      Posted · FB ID: {pr.reelId}
                    </span>
                  ) : (
                    <span className="text-red-400 break-words sm:text-right max-w-md">
                      {pr.error || 'Facebook API rejected upload.'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Key Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 py-3.5 px-5 bg-[#111114] border border-zinc-800/90 rounded-lg">
        <div>
          <span className="text-[11px] text-zinc-500 block">Connected Pages</span>
          <span className="text-xl font-mono-tabular font-semibold text-zinc-100">
            {enabledPagesCount} / {pages.length}
          </span>
        </div>
        <div>
          <span className="text-[11px] text-zinc-500 block">Reels Published</span>
          <span className="text-xl font-mono-tabular font-semibold text-zinc-100">
            {state.totalReelsPublished}
          </span>
        </div>
        <div>
          <span className="text-[11px] text-zinc-500 block">Tracked Plays</span>
          <span className="text-xl font-mono-tabular font-semibold text-zinc-100">
            {totalPlays.toLocaleString()}
          </span>
        </div>
        <div>
          <span className="text-[11px] text-zinc-500 block">System Status</span>
          <span
            className={`text-sm font-medium block truncate mt-0.5 ${
              state.runtimeStatus !== 'idle'
                ? 'text-amber-400'
                : config.enabled
                  ? 'text-emerald-400'
                  : 'text-zinc-400'
            }`}
          >
            {state.runtimeStatus !== 'idle'
              ? state.runtimeDetail
              : config.enabled
                ? `Active · ${config.postsPerDay} reels/day`
                : 'Paused · Manual Post Now ready'}
          </span>
        </div>
      </div>

      {/* Gemini Autonomous Growth Brain Card */}
      <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-800/70">
          <div className="flex items-center gap-2.5">
            <Brain className="w-5 h-5 text-sky-400 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                Gemini AI Growth Brain
              </h2>
              <p className="text-xs text-zinc-400">
                Full control mode: Gemini analyzes your ranking reels and picks the next best topic,
                hook, voice, and theme automatically.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="flex items-center gap-2 text-xs text-zinc-200 px-3 py-1.5 rounded-md bg-[#09090B] border border-zinc-800 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autonomousMode}
                onChange={(e) => updateConfig({ autonomousMode: e.target.checked })}
                className="accent-sky-400 w-3.5 h-3.5 cursor-pointer"
              />
              <span>Full AI Control</span>
            </label>
            <label
              className="flex items-center gap-2 text-xs text-zinc-200 px-3 py-1.5 rounded-md bg-[#09090B] border border-zinc-800 cursor-pointer"
              title="Har page ke liye alag script, voice, theme aur MP4 video banta hai (safe & original)"
            >
              <input
                type="checkbox"
                checked={config.uniquePerPage}
                onChange={(e) => updateConfig({ uniquePerPage: e.target.checked })}
                className="accent-emerald-400 w-3.5 h-3.5 cursor-pointer"
              />
              <span>Unique Reel / Page</span>
            </label>
            <button
              type="button"
              onClick={handleSyncInsights}
              disabled={busyAction !== null || enabledPagesCount === 0}
              className="h-8 px-3 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              {busyAction === 'insights' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <TrendingUp className="w-3.5 h-3.5" />
              )}
              <span>Sync Insights</span>
            </button>
            <button
              type="button"
              onClick={handleRefreshAiStrategy}
              disabled={busyAction !== null}
              className="h-8 px-3 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-xs font-semibold text-zinc-950 flex items-center gap-1.5 cursor-pointer"
            >
              {busyAction === 'strategy' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Brain className="w-3.5 h-3.5" />
              )}
              <span>Decide Next Reel</span>
            </button>
          </div>
        </div>

        {aiStrategy ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="bg-[#09090B] border border-zinc-800 rounded-lg p-3.5 space-y-1">
              <span className="text-[11px] text-sky-400 font-medium block">
                Next Winning Topic (Chosen by Gemini)
              </span>
              <p className="text-sm font-semibold text-zinc-100 leading-snug">
                {aiStrategy.nextTopic}
              </p>
              <p className="text-[11px] text-zinc-500 pt-1">
                Hook: {aiStrategy.angle}
              </p>
            </div>

            <div className="bg-[#09090B] border border-zinc-800 rounded-lg p-3.5 space-y-1">
              <span className="text-[11px] text-emerald-400 font-medium block">
                What&apos;s Ranking Best
              </span>
              <p className="text-zinc-200 leading-relaxed">{aiStrategy.winningPattern}</p>
              <p className="text-[11px] text-zinc-500 pt-1">
                Voice: {aiStrategy.voice} · Theme: {aiStrategy.themeId}
              </p>
            </div>

            <div className="bg-[#09090B] border border-zinc-800 rounded-lg p-3.5 space-y-1">
              <span className="text-[11px] text-zinc-400 font-medium block">
                Why Gemini Picked This
              </span>
              <p className="text-zinc-300 leading-relaxed">{aiStrategy.reasoning}</p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-zinc-400 bg-[#09090B] border border-dashed border-zinc-800 rounded-lg p-4">
            Click <strong className="text-zinc-200">Decide Next Reel</strong> or{' '}
            <strong className="text-zinc-200">Post Now</strong> to let Gemini analyze your Facebook
            Reels insights and choose the highest-growth topic automatically.
          </p>
        )}
      </section>

      {/* Main 2-column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-6 items-start">
        {/* LEFT: Pages + Schedule + Ranking Insights */}
        <div className="space-y-5">
          {/* Connected Pages */}
          <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/70">
              <h2 className="text-sm font-semibold text-zinc-100">
                Connected Facebook Pages ({pages.length})
              </h2>
              <div className="flex items-center gap-2">
                {pages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleCheckPermissions}
                    disabled={busyAction !== null}
                    className="h-7 px-2.5 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-[11px] text-zinc-200 flex items-center gap-1 cursor-pointer"
                  >
                    {busyAction === 'perms' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3 h-3 text-sky-400" />
                    )}
                    <span>Check Permissions</span>
                  </button>
                )}
                <div className="flex items-center gap-1 p-0.5 bg-[#09090B] border border-zinc-800 rounded">
                  <button
                    type="button"
                    onClick={() => setConnectMode('token')}
                    className={`px-2 py-1 text-[11px] rounded cursor-pointer ${
                      connectMode === 'token'
                        ? 'bg-zinc-800 text-white'
                        : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    All Pages Token
                  </button>
                  <button
                    type="button"
                    onClick={() => setConnectMode('manual')}
                    className={`px-2 py-1 text-[11px] rounded cursor-pointer ${
                      connectMode === 'manual'
                        ? 'bg-zinc-800 text-white'
                        : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    Single Page ID
                  </button>
                </div>
              </div>
            </div>

            {pages.length === 0 ? (
              <p className="text-xs text-zinc-500 py-3 text-center border border-dashed border-zinc-800 rounded-md">
                No Facebook pages connected yet. Add your token below once.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-800/70">
                {pages.map((p) => (
                  <li key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100 truncate">
                          {p.name}
                        </span>
                        <span className="text-[11px] text-zinc-500 font-mono-tabular">
                          {p.tokenPreview}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        ID {p.id} · {p.category} · {p.reelsPublished} reels posted
                      </p>
                      {p.lastTopicUsed && (
                        <p className="text-[11px] text-sky-400/90 mt-0.5 truncate max-w-md">
                          Last unique topic: {p.lastTopicUsed}
                        </p>
                      )}
                      {p.lastError && (
                        <p className="text-[11px] text-red-400 mt-0.5 break-words">
                          {p.lastError}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <input
                        type="checkbox"
                        checked={p.enabled}
                        onChange={(e) => handleTogglePage(p.id, e.target.checked)}
                        title="Auto-post Reels to this page"
                        className="accent-emerald-500 w-4 h-4 cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => handleDeletePage(p.id)}
                        className="h-7 w-7 rounded border border-zinc-800 bg-zinc-900 text-zinc-500 hover:text-red-400 flex items-center justify-center cursor-pointer"
                        title="Disconnect page"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Live permission diagnostic summary */}
            {permResults.length > 0 && (
              <div className="bg-[#09090B] border border-zinc-800 rounded-lg p-3 space-y-2 text-[11px]">
                {permResults.map((d) => (
                  <div
                    key={d.pageId}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-zinc-800/60 pb-1.5 last:border-b-0 last:pb-0"
                  >
                    <div>
                      <span className="text-zinc-200 font-medium">{d.pageName}</span>
                      <span className="text-zinc-500 ml-1.5">({d.tokenType} token)</span>
                    </div>
                    <span className={d.canPostReels ? 'text-emerald-400' : 'text-amber-400'}>
                      {d.hint}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Add more pages form */}
            <div className="pt-3 border-t border-zinc-800/70 space-y-2">
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                To fix <span className="text-zinc-200 font-mono-tabular">#200 permission</span>{' '}
                errors: generate a token with{' '}
                <span className="text-zinc-200 font-mono-tabular">pages_show_list</span>,{' '}
                <span className="text-zinc-200 font-mono-tabular">pages_read_engagement</span>, and{' '}
                <span className="text-zinc-200 font-mono-tabular">pages_manage_posts</span> (plus{' '}
                <span className="text-zinc-200 font-mono-tabular">read_insights</span> for rankings),
                then paste it via <strong>All Pages Token</strong>.
              </p>
              {connectMode === 'token' ? (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={userToken}
                    onChange={(e) => setUserToken(e.target.value)}
                    placeholder="Add/refresh all pages via User Token (EAA...)"
                    className="flex-1 h-9 bg-[#09090B] border border-zinc-800 rounded-md px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                  />
                  <button
                    type="button"
                    onClick={handleConnectAllPages}
                    disabled={busyAction === 'connect'}
                    className="h-9 px-4 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {busyAction === 'connect' ? 'Syncing...' : 'Fetch All Pages'}
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={manualPageId}
                    onChange={(e) => setManualPageId(e.target.value)}
                    placeholder="Facebook Page ID (digits)"
                    className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded-md px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                  />
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="password"
                      value={manualPageToken}
                      onChange={(e) => setManualPageToken(e.target.value)}
                      placeholder="Page Access Token (EAA...)"
                      className="flex-1 h-9 bg-[#09090B] border border-zinc-800 rounded-md px-3 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                    />
                    <button
                      type="button"
                      onClick={handleConnectSinglePage}
                      disabled={busyAction === 'connect'}
                      className="h-9 px-4 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {busyAction === 'connect' ? 'Verifying...' : 'Connect Page'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Ranking Insights Leaderboard */}
          <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/70">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Top-Ranking Reels Insights
                </h2>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {state.lastInsightsSyncIso
                    ? `Last synced ${new Date(state.lastInsightsSyncIso).toLocaleTimeString()}`
                    : 'Click Sync Insights to pull live plays, likes & comments from Facebook'}
                </p>
              </div>
            </div>

            {trackedReels.length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center">
                No Reel metrics pulled yet. Once reels are published, click{' '}
                <strong className="text-zinc-300">Sync Insights</strong> so Gemini learns what ranks
                best.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 text-[11px] text-zinc-500">
                      <th className="py-2 pr-3">Reel / Page</th>
                      <th className="py-2 px-2 text-right">Plays</th>
                      <th className="py-2 px-2 text-right">Likes</th>
                      <th className="py-2 px-2 text-right">Comments</th>
                      <th className="py-2 pl-2 text-right">Rank</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {trackedReels.slice(0, 8).map((r) => (
                      <tr key={r.videoId} className="hover:bg-zinc-900/50">
                        <td className="py-2 pr-3 max-w-[240px]">
                          <div className="flex items-center gap-1.5">
                            <span className="text-zinc-100 font-medium truncate">{r.title}</span>
                            {r.permalinkUrl && (
                              <a
                                href={r.permalinkUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-zinc-500 hover:text-sky-400 shrink-0"
                                title="Open on Facebook"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                          <span className="text-[11px] text-zinc-500 block">{r.pageName}</span>
                        </td>
                        <td className="py-2 px-2 text-right font-mono-tabular text-zinc-200">
                          {r.plays.toLocaleString()}
                        </td>
                        <td className="py-2 px-2 text-right font-mono-tabular text-zinc-300">
                          {r.likes.toLocaleString()}
                        </td>
                        <td className="py-2 px-2 text-right font-mono-tabular text-zinc-300">
                          {r.comments.toLocaleString()}
                        </td>
                        <td className="py-2 pl-2 text-right font-mono-tabular text-emerald-400 font-semibold">
                          {r.rankScore.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Today's Random Schedule */}
          <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/70">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Today&apos;s Random Reel Schedule ({state.scheduleDateKey})
                </h2>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {config.postsPerDay} reels randomly spaced between {config.windowStartHour}:00 and{' '}
                  {config.windowEndHour}:00 ({config.timezone})
                </p>
              </div>
              <button
                type="button"
                onClick={handleRegenerateSchedule}
                disabled={busyAction === 'schedule'}
                className="h-8 px-2.5 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Shuffle Times</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {todaySlots.map((slot, idx) => (
                <div
                  key={slot.id}
                  className="bg-[#09090B] border border-zinc-800/90 rounded-lg p-3 space-y-1"
                >
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>Slot {idx + 1}</span>
                    <span
                      className={
                        slot.status === 'completed'
                          ? 'text-emerald-400'
                          : slot.status === 'failed'
                            ? 'text-red-400'
                            : slot.status === 'running'
                              ? 'text-amber-400'
                              : 'text-zinc-400'
                      }
                    >
                      {slot.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-sm font-mono-tabular font-semibold text-zinc-100">
                    <Clock className="w-3.5 h-3.5 text-red-400" />
                    <span>{slot.displayTime}</span>
                  </div>
                  {slot.title && (
                    <p className="text-[11px] text-zinc-400 truncate">{slot.title}</p>
                  )}
                  {slot.pageResults && slot.pageResults.length > 0 && (
                    <ul className="pt-1 border-t border-zinc-800/70 space-y-0.5">
                      {slot.pageResults.map((pr) => (
                        <li
                          key={`${slot.id}-${pr.pageId}`}
                          className="text-[10px] text-zinc-500 flex items-center justify-between gap-1"
                        >
                          <span className="truncate text-zinc-300">{pr.pageName}</span>
                          <span
                            className={
                              pr.status === 'posted'
                                ? 'text-emerald-400 shrink-0'
                                : 'text-red-400 shrink-0'
                            }
                          >
                            {pr.status === 'posted' ? 'unique' : 'failed'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-zinc-800/70 space-y-1.5">
              <span className="text-[11px] text-zinc-400 block">
                24/7 Keep-Alive Cron URL (ping every 5 min when app sleeps):
              </span>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-[#09090B] border border-zinc-800 rounded px-2.5 py-1.5 text-[11px] font-mono-tabular text-zinc-300 truncate">
                  POST {cronEndpoint}
                </code>
                <button
                  type="button"
                  onClick={handleCopyCron}
                  className="h-8 px-2.5 rounded border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-[11px] text-zinc-300 flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedCron ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedCron ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* RIGHT: Reel Preferences + Topic Pool + Activity Log */}
        <div className="space-y-5">
          <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-zinc-100 pb-2 border-b border-zinc-800/70">
              Daily Reel Settings
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Base Niche</label>
                <select
                  value={config.nicheId}
                  onChange={(e) => {
                    const preset = NICHE_PRESETS.find((n) => n.id === e.target.value);
                    if (!preset) return;
                    updateConfig({
                      nicheId: preset.id,
                      nicheLabel: preset.label,
                      nicheTagline: preset.tagline,
                      styleNote: preset.defaultStyleNote,
                      voice: preset.defaultVoice,
                      themeId: preset.defaultThemeId,
                    });
                  }}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs text-zinc-100"
                >
                  {NICHE_PRESETS.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Language</label>
                <select
                  value={config.language}
                  onChange={(e) =>
                    updateConfig({
                      language: e.target.value as AutomationConfig['language'],
                    })
                  }
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs text-zinc-100"
                >
                  <option value="hinglish">Hinglish</option>
                  <option value="hindi">Hindi</option>
                  <option value="english">English</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Default Voice</label>
                <select
                  value={config.voice}
                  onChange={(e) =>
                    updateConfig({ voice: e.target.value as AutomationConfig['voice'] })
                  }
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs text-zinc-100"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} ({v.vibe})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Default Theme</label>
                <select
                  value={config.themeId}
                  onChange={(e) => updateConfig({ themeId: e.target.value })}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs text-zinc-100"
                >
                  {THEME_PRESETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Duration</label>
                <select
                  value={config.targetDurationSec}
                  onChange={(e) =>
                    updateConfig({ targetDurationSec: Number(e.target.value) })
                  }
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs font-mono-tabular text-zinc-100"
                >
                  {DURATION_OPTIONS.map((d) => (
                    <option key={d.sec} value={d.sec}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Speed</label>
                <select
                  value={config.speed}
                  onChange={(e) => updateConfig({ speed: Number(e.target.value) })}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs font-mono-tabular text-zinc-100"
                >
                  <option value={1.0}>1.0x</option>
                  <option value={1.2}>1.2x</option>
                  <option value={1.3}>1.3x (Default)</option>
                  <option value={1.4}>1.4x</option>
                  <option value={1.5}>1.5x</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Reels Per Day</label>
                <select
                  value={config.postsPerDay}
                  onChange={(e) => updateConfig({ postsPerDay: Number(e.target.value) })}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs font-mono-tabular text-zinc-100"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} reel{n > 1 ? 's' : ''} / day
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Timezone</label>
                <select
                  value={config.timezone}
                  onChange={(e) => updateConfig({ timezone: e.target.value })}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs text-zinc-100"
                >
                  <option value="Asia/Kolkata">India (IST)</option>
                  <option value="UTC">UTC</option>
                  <option value="Asia/Dubai">Dubai (GST)</option>
                  <option value="America/New_York">New York (ET)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">Start Hour</label>
                <select
                  value={config.windowStartHour}
                  onChange={(e) => updateConfig({ windowStartHour: Number(e.target.value) })}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs font-mono-tabular text-zinc-100"
                >
                  {[6, 7, 8, 9, 10, 11, 12].map((h) => (
                    <option key={h} value={h}>
                      {h}:00 AM
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-zinc-400">End Hour</label>
                <select
                  value={config.windowEndHour}
                  onChange={(e) => updateConfig({ windowEndHour: Number(e.target.value) })}
                  className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded px-2 text-xs font-mono-tabular text-zinc-100"
                >
                  {[18, 19, 20, 21, 22, 23].map((h) => (
                    <option key={h} value={h}>
                      {h - 12}:00 PM
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between text-xs text-zinc-200 pt-2 border-t border-zinc-800/70 cursor-pointer">
              <span>Include cinematic sub-bass beat</span>
              <input
                type="checkbox"
                checked={config.includeBeat}
                onChange={(e) => updateConfig({ includeBeat: e.target.checked })}
                className="accent-red-500 w-4 h-4 cursor-pointer"
              />
            </label>

            <div className="space-y-1">
              <label className="text-[11px] text-zinc-400">
                Optional Text Watermark (no logo)
              </label>
              <input
                type="text"
                value={config.watermarkText}
                onChange={(e) => updateConfig({ watermarkText: e.target.value })}
                placeholder="Leave blank for clean video"
                className="w-full h-8 bg-[#09090B] border border-zinc-800 rounded px-2.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
              />
            </div>
          </section>

          {/* Motivational Topic Auto-Select Library */}
          <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/70">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Motivational Topics ({config.autoTopics.length})
                </h2>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {config.topicMode === 'auto'
                    ? `Auto-Select ON · AI chooses from all ${MOTIVATIONAL_CATEGORIES.length} motivational categories`
                    : 'Custom Pool Only · AI picks only from your list below'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={config.topicMode}
                  onChange={(e) =>
                    updateConfig({
                      topicMode: e.target.value as AutomationConfig['topicMode'],
                    })
                  }
                  className="h-8 bg-[#09090B] border border-zinc-800 rounded px-2 text-[11px] text-zinc-100 cursor-pointer"
                >
                  <option value="auto">Auto-Select (All)</option>
                  <option value="pool">Custom Pool Only</option>
                </select>
                <button
                  type="button"
                  onClick={handleLoadAllMotivationalTopics}
                  disabled={busyAction === 'topics'}
                  className="h-8 px-2.5 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] text-zinc-200 whitespace-nowrap cursor-pointer"
                >
                  Load All
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-zinc-400 bg-[#09090B] border border-zinc-800/70 rounded-lg px-3 py-2">
              {MOTIVATIONAL_CATEGORIES.map((cat) => (
                <div key={cat.id} className="truncate">
                  {cat.label}
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddTopic();
                }}
                placeholder="Add custom motivational topic..."
                className="flex-1 h-8 bg-[#09090B] border border-zinc-800 rounded px-2.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
              />
              <button
                type="button"
                onClick={handleAddTopic}
                className="h-8 px-3 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-100 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
            <ul className="max-h-44 overflow-y-auto divide-y divide-zinc-800/60">
              {config.autoTopics.map((topic, idx) => (
                <li
                  key={`${idx}-${topic.slice(0, 12)}`}
                  className="py-1.5 flex items-center justify-between gap-2 text-xs text-zinc-300"
                >
                  <span className="truncate">{topic}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTopic(idx)}
                    className="text-zinc-600 hover:text-red-400 shrink-0 cursor-pointer"
                    aria-label="Remove topic"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {/* Activity Log */}
          <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/70">
              <h2 className="text-sm font-semibold text-zinc-100">Activity Log</h2>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearLogs}
                  className="text-[11px] text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-zinc-800/60">
              {logs.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">No activity logged yet.</p>
              ) : (
                logs.map((entry) => (
                  <div
                    key={entry.id}
                    className="py-2 flex flex-col gap-0.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-medium ${
                          entry.type === 'success'
                            ? 'text-emerald-400'
                            : entry.type === 'error'
                              ? 'text-red-400'
                              : entry.type === 'warning'
                                ? 'text-amber-400'
                                : 'text-zinc-500'
                        }`}
                      >
                        {entry.type}
                      </span>
                      <span className="text-[10px] font-mono-tabular text-zinc-500">
                        {new Date(entry.timestampIso).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <span className="text-zinc-300 break-words">{entry.message}</span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Server MP4 Preview Modal */}
      {previewUrl && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#111114] border border-zinc-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-100">
                Server Reel Preview ({config.speed.toFixed(1)}x)
              </h3>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewUrl);
                  setPreviewUrl(null);
                }}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-[9/16] max-h-[400px] mx-auto bg-black rounded-lg overflow-hidden border border-zinc-800">
              <video
                src={previewUrl}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
