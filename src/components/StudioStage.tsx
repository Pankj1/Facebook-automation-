import { useEffect, useRef } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CinematicBgStyle, ThemePreset, TimelineScene } from '../types';
import { renderKineticFrame } from '../engine/kineticRenderer';
import { formatTimecode } from '../engine/agentPipeline';

interface StudioStageProps {
  scenes: TimelineScene[];
  envelope: number[];
  theme: ThemePreset;
  bgStyle: CinematicBgStyle;
  handle: string;
  showOutroHandle: boolean;
  speed: number;
  baseDurationSec: number;
  currentBaseTime: number;
  isPlaying: boolean;
  hasVoiceAudio: boolean;
  muted: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeekBaseTime: (sec: number) => void;
  onToggleMute: () => void;
  onActiveSceneChange?: (sceneId: string | null) => void;
}

export function StudioStage({
  scenes,
  envelope,
  theme,
  bgStyle,
  handle,
  showOutroHandle,
  speed,
  baseDurationSec,
  currentBaseTime,
  isPlaying,
  hasVoiceAudio,
  muted,
  onTogglePlay,
  onRestart,
  onSeekBaseTime,
  onToggleMute,
  onActiveSceneChange,
}: StudioStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastSceneIdRef = useRef<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const active = renderKineticFrame({
      ctx,
      width: canvas.width,
      height: canvas.height,
      baseTimeSec: currentBaseTime,
      baseDurationSec,
      speed,
      scenes,
      envelope,
      theme,
      bgStyle,
      handle,
      showOutroHandle,
    });

    const nextId = active?.id ?? null;
    if (nextId !== lastSceneIdRef.current) {
      lastSceneIdRef.current = nextId;
      onActiveSceneChange?.(nextId);
    }
  }, [
    scenes,
    envelope,
    theme,
    bgStyle,
    handle,
    showOutroHandle,
    speed,
    baseDurationSec,
    currentBaseTime,
    onActiveSceneChange,
  ]);

  // Also ensure fonts re-render the canvas cleanly once Google Fonts load
  useEffect(() => {
    let active = true;
    document.fonts?.ready?.then(() => {
      if (!active) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderKineticFrame({
        ctx,
        width: canvas.width,
        height: canvas.height,
        baseTimeSec: currentBaseTime,
        baseDurationSec,
        speed,
        scenes,
        envelope,
        theme,
        bgStyle,
        handle,
        showOutroHandle,
      });
    });
    return () => {
      active = false;
    };
  }, [theme, bgStyle, scenes, baseDurationSec, currentBaseTime, envelope, handle, showOutroHandle, speed]);

  const realDuration = baseDurationSec / Math.max(0.5, speed);
  const realCurrent = Math.min(realDuration, currentBaseTime / Math.max(0.5, speed));
  const progressPct =
    baseDurationSec > 0 ? Math.min(100, (currentBaseTime / baseDurationSec) * 100) : 0;

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {/* 9:16 Vertical Preview Stage */}
      <div className="relative w-full max-w-[330px] aspect-[9/16] bg-black rounded-xl overflow-hidden border border-zinc-800 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <canvas
          ref={canvasRef}
          width={720}
          height={1280}
          onClick={onTogglePlay}
          className="w-full h-full block cursor-pointer"
          aria-label="9:16 Kinetic typography reel preview"
        />

        {/* Subtle play overlay only when paused at start */}
        {!isPlaying && currentBaseTime < 0.05 && (
          <button
            type="button"
            onClick={onTogglePlay}
            className="absolute inset-0 flex items-center justify-center bg-black/25 hover:bg-black/15 transition-colors cursor-pointer"
            aria-label="Play preview"
          >
            <span className="w-14 h-14 rounded-full bg-zinc-950/80 border border-white/20 flex items-center justify-center text-white backdrop-blur-sm">
              <Play className="w-6 h-6 ml-0.5 fill-current" />
            </span>
          </button>
        )}
      </div>

      {/* Transport & Audio Waveform Timeline */}
      <div className="w-full max-w-[440px] bg-[#111114] border border-zinc-800/90 rounded-lg p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              className="h-9 px-3.5 rounded-md bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Play</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onRestart}
              className="h-9 w-9 rounded-md border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
              title="Restart preview"
              aria-label="Restart preview"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              className="h-9 w-9 rounded-md border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
              title={muted ? 'Unmute audio' : 'Mute audio'}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? (
                <VolumeX className="w-3.5 h-3.5 text-zinc-500" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="text-xs text-zinc-400 font-mono-tabular whitespace-nowrap">
            <span className="text-zinc-100">{formatTimecode(realCurrent)}</span>
            <span className="mx-1.5 text-zinc-600">/</span>
            <span>{formatTimecode(realDuration)}</span>
            <span className="mx-1.5 text-zinc-700">·</span>
            <span className="text-red-400 font-semibold">{speed.toFixed(1)}x</span>
          </div>
        </div>

        {/* Clickable RMS waveform progress scrubber */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Seek timeline"
          aria-valuemin={0}
          aria-valuemax={Math.round(realDuration * 10)}
          aria-valuenow={Math.round(realCurrent * 10)}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            onSeekBaseTime(frac * baseDurationSec);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') onSeekBaseTime(Math.min(baseDurationSec, currentBaseTime + 0.5));
            if (e.key === 'ArrowLeft') onSeekBaseTime(Math.max(0, currentBaseTime - 0.5));
          }}
          className="relative h-10 bg-[#09090B] border border-zinc-800/80 rounded-md px-1.5 flex items-center gap-[2px] cursor-pointer overflow-hidden focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-red-500"
        >
          {envelope.slice(0, 72).map((val, idx) => {
            const bucketPct = (idx / 72) * 100;
            const passed = bucketPct <= progressPct;
            const hPct = Math.max(16, Math.min(92, val * 92));
            return (
              <div
                key={idx}
                className="flex-1 rounded-[1px] transition-colors"
                style={{
                  height: `${hPct}%`,
                  backgroundColor: passed ? theme.primaryColor : '#27272e',
                  opacity: passed ? 0.95 : 0.72,
                }}
              />
            );
          })}

          {/* Subtle scene markers along bottom */}
          {scenes.map((sc) => {
            const leftPct = baseDurationSec > 0 ? (sc.startSec / baseDurationSec) * 100 : 0;
            return (
              <div
                key={sc.id}
                className="absolute bottom-0 w-[1px] h-2 bg-white/40 pointer-events-none"
                style={{ left: `${leftPct}%` }}
              />
            );
          })}

          {/* Playhead */}
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-white pointer-events-none"
            style={{ left: `${progressPct}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            {hasVoiceAudio
              ? 'Voiceover loaded · Synced to waveform'
              : 'Starter visual preview · Generate for Gemini voice'}
          </span>
          <span className="font-mono-tabular">720×1280 · 9:16</span>
        </div>
      </div>
    </div>
  );
}
