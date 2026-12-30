import { Plus, Trash2, Zap } from 'lucide-react';
import type {
  ColorTone,
  FontStyle,
  RawScriptScene,
  TimelineScene,
  VisualEffect,
} from '../types';
import { formatTimecode } from '../engine/agentPipeline';

interface TimelineEditorProps {
  spokenText: string;
  scenes: TimelineScene[];
  speed: number;
  activeSceneId: string | null;
  onChangeSpokenText: (text: string) => void;
  onUpdateScene: (index: number, patch: Partial<RawScriptScene>) => void;
  onAddScene: () => void;
  onDeleteScene: (index: number) => void;
  onSeekToScene: (scene: TimelineScene) => void;
  onRegenerateVoiceOnly: () => void;
  isBusy: boolean;
}

const TONES: Array<{ value: ColorTone; label: string }> = [
  { value: 'primary', label: 'Primary Glow' },
  { value: 'secondary', label: 'Secondary Cyan' },
  { value: 'white', label: 'Pure White' },
];

const FONTS: Array<{ value: FontStyle; label: string }> = [
  { value: 'extended', label: 'Extended Display' },
  { value: 'serif-flourish', label: 'Serif + Swash' },
  { value: 'condensed-italic', label: 'Condensed Italic' },
  { value: 'heavy-impact', label: 'Heavy Impact' },
];

const EFFECTS: Array<{ value: VisualEffect; label: string }> = [
  { value: 'glow-pop', label: 'Glow Pop' },
  { value: 'flourish-draw', label: 'Flourish Tail' },
  { value: 'streak-sweep', label: 'Streak Sweep' },
  { value: 'rgb-split', label: 'RGB Split' },
  { value: 'flash-burst', label: 'Flash Burst' },
  { value: 'stack-echo', label: 'Stacked Echo' },
];

export function TimelineEditor({
  spokenText,
  scenes,
  speed,
  activeSceneId,
  onChangeSpokenText,
  onUpdateScene,
  onAddScene,
  onDeleteScene,
  onSeekToScene,
  onRegenerateVoiceOnly,
  isBusy,
}: TimelineEditorProps) {
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-zinc-800">
        <div>
          <h1 className="text-2xl font-display font-semibold text-zinc-100 tracking-tight">
            Kinetic Beat Timeline
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Edit any word, swap font styles, toggle flash drops, or rewrite the spoken script.
            Changes update the 9:16 canvas immediately without calling any external API.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onAddScene}
            className="h-9 px-3.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Beat</span>
          </button>
          <button
            type="button"
            onClick={onRegenerateVoiceOnly}
            disabled={isBusy}
            className="h-9 px-3.5 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Re-generate Voice
          </button>
        </div>
      </div>

      {/* Spoken script box */}
      <div className="bg-[#111114] border border-zinc-800 rounded-lg p-4 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor="spoken-script-box" className="font-medium text-zinc-200">
            Voiceover Script (Sent to Voice Artist)
          </label>
          <span className="text-zinc-500 font-mono-tabular">
            {spokenText.trim().split(/\s+/).filter(Boolean).length} words · Output speed {speed.toFixed(1)}x
          </span>
        </div>
        <textarea
          id="spoken-script-box"
          value={spokenText}
          onChange={(e) => onChangeSpokenText(e.target.value)}
          rows={2}
          className="w-full bg-[#09090B] border border-zinc-800 rounded-md px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500 resize-none"
        />
      </div>

      {/* Editable beat rows */}
      <div className="bg-[#111114] border border-zinc-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-800 text-[11px] font-medium text-zinc-500">
                <th className="py-2.5 px-3 w-20">Time ({speed.toFixed(1)}x)</th>
                <th className="py-2.5 px-3 min-w-[140px]">Main Word</th>
                <th className="py-2.5 px-3 min-w-[120px]">Top / Echo</th>
                <th className="py-2.5 px-3 min-w-[130px]">Color</th>
                <th className="py-2.5 px-3 min-w-[150px]">Font Style</th>
                <th className="py-2.5 px-3 min-w-[140px]">Effect</th>
                <th className="py-2.5 px-3 w-20">Weight</th>
                <th className="py-2.5 px-3 w-24 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70 text-xs">
              {scenes.map((scene, idx) => {
                const isActive = scene.id === activeSceneId;
                return (
                  <tr
                    key={scene.id}
                    className={`transition-colors ${
                      isActive ? 'bg-red-500/10' : 'hover:bg-zinc-900/60'
                    }`}
                  >
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => onSeekToScene(scene)}
                        className="font-mono-tabular text-zinc-300 hover:text-white underline-offset-2 hover:underline cursor-pointer"
                        title="Jump preview to this beat"
                      >
                        {formatTimecode(scene.startSec / speed)}
                      </button>
                    </td>

                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={scene.word}
                        onChange={(e) =>
                          onUpdateScene(idx, { word: e.target.value.toUpperCase() })
                        }
                        className="w-full bg-[#09090B] border border-zinc-800 rounded px-2 py-1 text-zinc-100 font-semibold focus:outline-none focus:border-red-500"
                      />
                    </td>

                    <td className="py-2 px-3">
                      <div className="flex flex-col gap-1">
                        <input
                          type="text"
                          value={scene.topLabel || ''}
                          placeholder="Top label"
                          onChange={(e) =>
                            onUpdateScene(idx, {
                              topLabel: e.target.value.toUpperCase() || undefined,
                            })
                          }
                          className="w-full bg-[#09090B] border border-zinc-800/80 rounded px-2 py-0.5 text-[11px] text-zinc-300 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
                        />
                        <input
                          type="text"
                          value={scene.bottomEcho || ''}
                          placeholder="Bottom echo"
                          onChange={(e) =>
                            onUpdateScene(idx, {
                              bottomEcho: e.target.value.toUpperCase() || undefined,
                            })
                          }
                          className="w-full bg-[#09090B] border border-zinc-800/80 rounded px-2 py-0.5 text-[11px] text-zinc-300 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
                        />
                      </div>
                    </td>

                    <td className="py-2 px-3">
                      <select
                        value={scene.tone}
                        onChange={(e) =>
                          onUpdateScene(idx, { tone: e.target.value as ColorTone })
                        }
                        className="w-full bg-[#09090B] border border-zinc-800 rounded px-2 py-1 text-zinc-200 focus:outline-none focus:border-red-500"
                      >
                        {TONES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-2 px-3">
                      <select
                        value={scene.fontStyle}
                        onChange={(e) =>
                          onUpdateScene(idx, { fontStyle: e.target.value as FontStyle })
                        }
                        className="w-full bg-[#09090B] border border-zinc-800 rounded px-2 py-1 text-zinc-200 focus:outline-none focus:border-red-500"
                      >
                        {FONTS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-2 px-3">
                      <select
                        value={scene.effect}
                        onChange={(e) =>
                          onUpdateScene(idx, { effect: e.target.value as VisualEffect })
                        }
                        className="w-full bg-[#09090B] border border-zinc-800 rounded px-2 py-1 text-zinc-200 focus:outline-none focus:border-red-500"
                      >
                        {EFFECTS.map((fx) => (
                          <option key={fx.value} value={fx.value}>
                            {fx.label}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-2 px-3">
                      <input
                        type="number"
                        min={0.5}
                        max={2.2}
                        step={0.1}
                        value={scene.weight}
                        onChange={(e) =>
                          onUpdateScene(idx, {
                            weight: Math.min(2.2, Math.max(0.5, Number(e.target.value) || 1)),
                          })
                        }
                        className="w-16 bg-[#09090B] border border-zinc-800 rounded px-2 py-1 font-mono-tabular text-zinc-200 focus:outline-none focus:border-red-500"
                      />
                    </td>

                    <td className="py-2 px-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateScene(idx, { flashBefore: !scene.flashBefore })
                          }
                          title="Toggle flash drop transition"
                          aria-label="Toggle flash drop transition"
                          className={`h-7 w-7 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                            scene.flashBefore
                              ? 'border-red-500 bg-red-500/20 text-red-300'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          <Zap className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteScene(idx)}
                          disabled={scenes.length <= 2}
                          title="Delete beat"
                          aria-label="Delete beat"
                          className="h-7 w-7 rounded border border-zinc-800 bg-zinc-900 text-zinc-500 hover:text-red-400 hover:border-red-500/40 disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
