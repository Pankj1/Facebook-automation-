import type {
  GeneratedScript,
  RawScriptScene,
  TimelineScene,
} from '../types';

/**
 * Extracts a normalized RMS energy envelope from an AudioBuffer (no API needed).
 * Used by Agent 3 (Beat Director) to sync text cuts and VFX glow pulses to real speech energy.
 */
export function extractAudioEnvelope(
  buffer: AudioBuffer | null,
  buckets = 240,
): number[] {
  if (!buffer) {
    // Smooth rhythmic synthetic curve for silent preview mode
    return Array.from({ length: buckets }, (_, i) => {
      const t = i / buckets;
      const beat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 16)), 2.2);
      const swell = 0.25 + 0.55 * Math.sin(t * Math.PI);
      return Math.min(1, 0.22 + beat * 0.55 * swell);
    });
  }

  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / buckets));
  const raw: number[] = [];
  let maxVal = 0.0001;

  for (let i = 0; i < buckets; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let sumSq = 0;
    for (let j = start; j < end; j++) {
      const v = channel[j];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    raw.push(rms);
    if (rms > maxVal) maxVal = rms;
  }

  return raw.map((v) => Math.min(1, v / maxVal));
}

/**
 * Agent 3 (Beat Director) + Agent 4 (Typography & Swash Designer)
 * Builds a complete, frame-accurate TimelineScene[] from script + real audio duration.
 * Runs 100% locally in the browser with zero API calls.
 */
export function buildTimelineFromScript(
  script: GeneratedScript,
  baseDurationSec: number,
  envelope: number[],
): TimelineScene[] {
  const scenes = script.scenes;
  if (!scenes.length) return [];

  // Calculate active speech window (trim trailing/leading near-silence subtly)
  let leadTrim = 0;
  let trailTrim = 0;
  if (envelope.length > 20) {
    const threshold = 0.08;
    let firstActive = envelope.findIndex((v) => v > threshold);
    let lastActive = envelope.length - 1;
    while (lastActive > 0 && envelope[lastActive] <= threshold) lastActive--;

    if (firstActive > 0 && firstActive < envelope.length * 0.2) {
      leadTrim = (firstActive / envelope.length) * baseDurationSec * 0.65;
    }
    if (lastActive < envelope.length - 1 && lastActive > envelope.length * 0.75) {
      trailTrim =
        ((envelope.length - 1 - lastActive) / envelope.length) * baseDurationSec * 0.5;
    }
  }

  const usableDuration = Math.max(2.5, baseDurationSec - leadTrim - trailTrim);
  const totalWeight = scenes.reduce((acc, s) => acc + Math.max(0.45, s.weight || 1), 0);

  let cursor = leadTrim;
  return scenes.map((scene: RawScriptScene, idx: number): TimelineScene => {
    const normWeight = Math.max(0.45, scene.weight || 1) / totalWeight;
    const durationSec = Math.max(0.32, normWeight * usableDuration);
    const startSec = cursor;
    const endSec = idx === scenes.length - 1 ? baseDurationSec : cursor + durationSec;
    cursor = endSec;

    // Sample peak audio energy inside this scene's bucket window
    const bStart = Math.floor((startSec / baseDurationSec) * envelope.length);
    const bEnd = Math.min(
      envelope.length - 1,
      Math.max(bStart + 1, Math.floor((endSec / baseDurationSec) * envelope.length)),
    );
    let peak = 0.45;
    for (let b = bStart; b <= bEnd; b++) {
      if (envelope[b] > peak) peak = envelope[b];
    }

    // Agent 4: Typography & Swash direction styling
    const flourishDir: TimelineScene['flourishDir'] =
      scene.fontStyle === 'serif-flourish' || scene.effect === 'flourish-draw'
        ? idx % 3 === 0
          ? 'both'
          : idx % 2 === 0
            ? 'left'
            : 'right'
        : 'none';

    // Subtle rotation tilt on italic/streak moments
    const rotationDeg =
      scene.effect === 'streak-sweep'
        ? idx % 2 === 0
          ? -1.6
          : 1.4
        : scene.effect === 'stack-echo'
          ? -1.0
          : 0;

    // Build stacked echo trail from adjacent words (like reference video's "HAYE / HAYE / KHADI / SHARMAYE")
    const stackLayers: string[] = [];
    if (scene.topLabel) stackLayers.push(scene.topLabel);
    if (scene.effect === 'stack-echo') {
      if (idx > 0 && scenes[idx - 1].word !== scene.topLabel) {
        stackLayers.push(scenes[idx - 1].word);
      }
      if (scene.bottomEcho) stackLayers.push(scene.bottomEcho);
    } else if (scene.bottomEcho) {
      stackLayers.push(scene.bottomEcho);
    }

    return {
      ...scene,
      id: `scene-${idx}-${scene.word.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      startSec,
      endSec,
      durationSec: Math.max(0.25, endSec - startSec),
      rotationDeg,
      offsetY: idx % 4 === 1 ? -8 : idx % 4 === 3 ? 6 : 0,
      flourishDir,
      stackLayers: Array.from(new Set(stackLayers.filter(Boolean))),
      energyPeak: peak,
    };
  });
}

/**
 * Estimates a realistic base duration for starter / edited scripts when no WAV is decoded yet.
 */
export function estimateBaseDuration(script: GeneratedScript): number {
  const words = script.spokenText.trim().split(/\s+/).filter(Boolean).length;
  // ~2.35 words per second at 1x -> crisp ~10-12s when sped to 1.3x
  return Math.max(7.5, Math.min(24, words / 2.25 + 1.8));
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function arrayBufferToObjectUrl(buf: ArrayBuffer, mime = 'audio/wav'): string {
  const blob = new Blob([buf], { type: mime });
  return URL.createObjectURL(blob);
}

/**
 * Subtle studio helper to create a rhythmic beat pulse duration scaled by playback speed.
 */
export function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
