import type { CinematicBgStyle, ThemePreset, TimelineScene } from '../types';
import { renderKineticFrame } from './kineticRenderer';

/**
 * Generates a subtle moody sub-bass & pulse beat buffer (100% local, zero copyright/API).
 */
export function scheduleProceduralBeat(
  ctx: BaseAudioContext,
  destination: AudioNode,
  startTime: number,
  durationSec: number,
  volume: number,
  scenes: TimelineScene[],
  speed: number,
) {
  if (volume <= 0.01) return;

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(Math.min(0.45, volume * 0.5), startTime);
  masterGain.connect(destination);

  // Beat interval slightly tighter at 1.3x (~122 BPM base felt like crisp reel cadence)
  const stepSec = Math.max(0.32, 0.52 / Math.max(0.8, speed * 0.85));
  let t = 0;
  let stepIdx = 0;

  while (t < durationSec - 0.15) {
    const absT = startTime + t;
    // Deep warm kick/sub pulse
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(stepIdx % 4 === 0 ? 112 : 88, absT);
    osc.frequency.exponentialRampToValueAtTime(34, absT + 0.18);

    gain.gain.setValueAtTime(0.001, absT);
    gain.gain.linearRampToValueAtTime(stepIdx % 4 === 0 ? 0.65 : 0.36, absT + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, absT + 0.24);

    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(absT);
    osc.stop(absT + 0.26);

    t += stepSec;
    stepIdx++;
  }

  // Subtle riser/impact whoosh on flash-drop scenes
  for (const sc of scenes) {
    if (!sc.flashBefore && sc.effect !== 'flash-burst') continue;
    const hitT = startTime + sc.startSec / speed;
    if (hitT < startTime || hitT > startTime + durationSec) continue;

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(140, hitT);
    sub.frequency.exponentialRampToValueAtTime(28, hitT + 0.42);

    subGain.gain.setValueAtTime(0.8, hitT);
    subGain.gain.exponentialRampToValueAtTime(0.001, hitT + 0.46);

    sub.connect(subGain);
    subGain.connect(masterGain);
    sub.start(hitT);
    sub.stop(hitT + 0.48);
  }
}

export interface ExportVideoOptions {
  width: number;
  height: number;
  speed: number;
  baseDurationSec: number;
  scenes: TimelineScene[];
  envelope: number[];
  theme: ThemePreset;
  bgStyle: CinematicBgStyle;
  handle: string;
  showOutroHandle: boolean;
  voiceBuffer: AudioBuffer | null;
  bgmBuffer: AudioBuffer | null;
  includeBeat: boolean;
  beatVolume: number;
  voiceVolume: number;
  onProgress?: (pct: number) => void;
}

export interface ExportVideoResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  durationSec: number;
}

function chooseSupportedMimeType(): { mimeType: string; extension: string } {
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

/**
 * Agent 6 (Master Render & Export Editor)
 * Renders the 9:16 kinetic video on an offscreen canvas with audio sped accurately to 1.3x
 * (or user-selected speed) and records directly in the browser using MediaRecorder.
 * Zero external video-editing API keys required.
 */
export async function exportReelVideo(opts: ExportVideoOptions): Promise<ExportVideoResult> {
  const {
    width,
    height,
    speed,
    baseDurationSec,
    scenes,
    envelope,
    theme,
    bgStyle,
    handle,
    showOutroHandle,
    voiceBuffer,
    bgmBuffer,
    includeBeat,
    beatVolume,
    voiceVolume,
    onProgress,
  } = opts;

  // Wait for custom fonts so canvas export renders crisp typography
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available in this browser.');

  const totalRealSec = baseDurationSec / Math.max(0.5, speed);
  const fps = 30;
  const videoStream = canvas.captureStream(fps);

  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const activeSources: AudioBufferSourceNode[] = [];
  const startAudioAt = audioCtx.currentTime + 0.06;

  // Voiceover scaled accurately to 1.3x (or chosen speed)
  if (voiceBuffer) {
    const vSrc = audioCtx.createBufferSource();
    vSrc.buffer = voiceBuffer;
    vSrc.playbackRate.value = speed;
    const vGain = audioCtx.createGain();
    vGain.gain.value = Math.max(0, Math.min(1.5, voiceVolume));
    vSrc.connect(vGain);
    vGain.connect(dest);
    vSrc.start(startAudioAt);
    activeSources.push(vSrc);
  }

  // Optional user-uploaded background music
  if (bgmBuffer) {
    const bSrc = audioCtx.createBufferSource();
    bSrc.buffer = bgmBuffer;
    bSrc.loop = true;
    const bGain = audioCtx.createGain();
    bGain.gain.setValueAtTime(Math.max(0, Math.min(0.6, beatVolume * 0.6)), startAudioAt);
    bGain.gain.linearRampToValueAtTime(0.01, startAudioAt + totalRealSec);
    bSrc.connect(bGain);
    bGain.connect(dest);
    bSrc.start(startAudioAt);
    bSrc.stop(startAudioAt + totalRealSec + 0.1);
    activeSources.push(bSrc);
  } else if (includeBeat) {
    scheduleProceduralBeat(audioCtx, dest, startAudioAt, totalRealSec, beatVolume, scenes, speed);
  }

  // Merge video + audio tracks
  const combinedTracks: MediaStreamTrack[] = [
    ...videoStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ];
  const combinedStream = new MediaStream(combinedTracks);

  const format = chooseSupportedMimeType();
  const recorder = new MediaRecorder(combinedStream, {
    mimeType: format.mimeType,
    videoBitsPerSecond: width >= 1080 ? 7_500_000 : 4_200_000,
    audioBitsPerSecond: 128_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const completed = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: format.mimeType }));
    };
    recorder.onerror = (ev) => {
      reject(new Error(`Recording error: ${String((ev as Event & { error?: unknown }).error ?? 'Unknown')}`));
    };
  });

  // Draw initial frame before starting
  renderKineticFrame({
    ctx,
    width,
    height,
    baseTimeSec: 0,
    baseDurationSec,
    speed,
    scenes,
    envelope,
    theme,
    bgStyle,
    handle,
    showOutroHandle,
  });

  recorder.start(120);
  const wallStart = performance.now();

  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsedSec = (performance.now() - wallStart) / 1000;
      const clampedReal = Math.min(totalRealSec, elapsedSec);
      const baseTimeSec = Math.min(baseDurationSec, clampedReal * speed);

      renderKineticFrame({
        ctx,
        width,
        height,
        baseTimeSec,
        baseDurationSec,
        speed,
        scenes,
        envelope,
        theme,
        bgStyle,
        handle,
        showOutroHandle,
      });

      onProgress?.(Math.min(99, Math.round((clampedReal / totalRealSec) * 100)));

      if (elapsedSec >= totalRealSec + 0.08) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  const blob = await completed;

  activeSources.forEach((s) => {
    try {
      s.stop();
    } catch {
      // ignore already stopped
    }
  });
  await audioCtx.close().catch(() => {});
  onProgress?.(100);

  return {
    blob,
    mimeType: format.mimeType,
    extension: format.extension,
    durationSec: totalRealSec,
  };
}
