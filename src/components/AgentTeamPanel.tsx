import {
  AlertCircle,
  Check,
  Loader2,
  RefreshCw,
  Shuffle,
  Sliders,
} from 'lucide-react';
import type { AgentSkillState } from '../types';

interface AgentTeamPanelProps {
  agents: AgentSkillState[];
  variant?: 'compact' | 'full';
  onResyncLocal?: () => void;
  onShuffleStyles?: () => void;
  isBusy?: boolean;
}

export function AgentTeamPanel({
  agents,
  variant = 'compact',
  onResyncLocal,
  onShuffleStyles,
  isBusy = false,
}: AgentTeamPanelProps) {
  if (variant === 'compact') {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
          <h3 className="text-sm font-semibold text-zinc-100">Skill Agent Team</h3>
          <span className="text-xs text-zinc-500">2 AI · 4 Local</span>
        </div>

        <ul className="divide-y divide-zinc-800/60">
          {agents.map((agent) => (
            <li
              key={agent.id}
              className="py-2.5 flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono-tabular text-zinc-500">
                    0{agent.order}
                  </span>
                  <span className="text-[13px] font-medium text-zinc-100 truncate">
                    {agent.name}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 mt-0.5 truncate">
                  {agent.detail}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 pt-0.5">
                <span
                  className={`text-[11px] whitespace-nowrap ${
                    agent.engine === 'Gemini API' ? 'text-sky-400' : 'text-zinc-500'
                  }`}
                >
                  {agent.engine === 'Gemini API' ? 'Gemini' : 'Local'}
                </span>
                {agent.status === 'working' && (
                  <Loader2 className="w-3.5 h-3.5 text-red-400 animate-spin" />
                )}
                {agent.status === 'done' && (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                )}
                {agent.status === 'error' && (
                  <AlertCircle className="w-3.5 h-3.5 text-red-400" />
                )}
                {agent.status === 'idle' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-700" />
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-zinc-800">
        <div>
          <h1 className="text-2xl font-display font-semibold text-zinc-100 tracking-tight">
            Skill Agent Team Architecture
          </h1>
          <p className="text-sm text-zinc-400 mt-1.5 max-w-2xl">
            Only Script Writer and Voice Artist call the server-side Gemini API. All beat-syncing,
            swash typography, neon compositing, 1.3x audio pacing, and video export run locally inside
            your browser with zero external video-editing API keys.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onResyncLocal && (
            <button
              type="button"
              onClick={onResyncLocal}
              disabled={isBusy}
              className="h-9 px-3.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-sync Timeline</span>
            </button>
          )}
          {onShuffleStyles && (
            <button
              type="button"
              onClick={onShuffleStyles}
              disabled={isBusy}
              className="h-9 px-3.5 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>Remix Type Styles</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {agents.map((agent) => (
          <div
            key={agent.id}
            className="bg-[#111114] border border-zinc-800/90 rounded-lg p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span className="font-mono-tabular">Agent 0{agent.order}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    agent.engine === 'Gemini API' ? 'text-sky-400 font-medium' : 'text-emerald-400 font-medium'
                  }
                >
                  {agent.engine}
                </span>
              </div>

              <div>
                <h2 className="text-base font-semibold text-zinc-100">{agent.name}</h2>
                <p className="text-xs text-zinc-400 mt-0.5">{agent.role}</p>
              </div>

              <p className="text-sm text-zinc-300 leading-relaxed">{agent.skillSummary}</p>
            </div>

            <div className="pt-3 border-t border-zinc-800/70 flex items-center justify-between text-xs">
              <span className="text-zinc-500 truncate">{agent.detail}</span>
              <span className="flex items-center gap-1.5 shrink-0 ml-2 text-zinc-300">
                {agent.status === 'working' && (
                  <>
                    <Loader2 className="w-3.5 h-3.5 text-red-400 animate-spin" />
                    <span>Running</span>
                  </>
                )}
                {agent.status === 'done' && (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Complete</span>
                  </>
                )}
                {agent.status === 'error' && (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-red-400" />
                    <span>Error</span>
                  </>
                )}
                {agent.status === 'idle' && (
                  <>
                    <Sliders className="w-3.5 h-3.5 text-zinc-500" />
                    <span>Ready</span>
                  </>
                )}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
