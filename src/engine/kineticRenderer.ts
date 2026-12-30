import type {
  CinematicBgStyle,
  FontStyle,
  ThemePreset,
  TimelineScene,
} from '../types';

export interface RenderFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  baseTimeSec: number; // Current time inside the 1x base timeline
  baseDurationSec: number;
  speed: number; // e.g. 1.3
  scenes: TimelineScene[];
  envelope: number[];
  theme: ThemePreset;
  bgStyle: CinematicBgStyle;
  handle: string;
  showOutroHandle: boolean;
}

interface EmberParticle {
  x: number;
  y: number;
  r: number;
  speedY: number;
  driftX: number;
  phase: number;
  alpha: number;
}

interface BokehOrb {
  x: number;
  y: number;
  r: number;
  speedX: number;
  speedY: number;
  phase: number;
  isSecondary: boolean;
}

const PARTICLES: EmberParticle[] = Array.from({ length: 42 }, (_, i) => {
  const r1 = ((i * 9301 + 49297) % 233280) / 233280;
  const r2 = ((i * 7919 + 12347) % 233280) / 233280;
  const r3 = ((i * 3571 + 29173) % 233280) / 233280;
  return {
    x: r1,
    y: r2,
    r: 0.7 + r3 * 2.2,
    speedY: 0.015 + r3 * 0.042,
    driftX: (r1 - 0.5) * 0.025,
    phase: r2 * Math.PI * 2,
    alpha: 0.14 + r3 * 0.42,
  };
});

const BOKEH_ORBS: BokehOrb[] = Array.from({ length: 14 }, (_, i) => {
  const r1 = ((i * 4217 + 19301) % 233280) / 233280;
  const r2 = ((i * 6599 + 8123) % 233280) / 233280;
  const r3 = ((i * 2311 + 54713) % 233280) / 233280;
  return {
    x: r1,
    y: r2,
    r: 0.06 + r3 * 0.15,
    speedX: (r2 - 0.5) * 0.02,
    speedY: (r3 - 0.5) * 0.025 - 0.008,
    phase: r1 * Math.PI * 2,
    isSecondary: i % 3 === 0,
  };
});

// Subtle pre-rendered film grain pattern canvas for genuine cinematic texture
let cachedGrainCanvas: HTMLCanvasElement | null = null;
function getGrainCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const g = document.createElement('canvas');
  g.width = 160;
  g.height = 160;
  const gctx = g.getContext('2d');
  if (!gctx) return null;
  const img = gctx.createImageData(160, 160);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 128 + (Math.random() - 0.5) * 90;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 28;
  }
  gctx.putImageData(img, 0, 0);
  cachedGrainCanvas = g;
  return g;
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function easeOutExpo(t: number): number {
  if (t >= 1) return 1;
  if (t <= 0) return 0;
  return 1 - Math.pow(2, -10 * t);
}

function sampleEnvelope(
  envelope: number[],
  baseTimeSec: number,
  baseDurationSec: number,
): number {
  if (!envelope.length || baseDurationSec <= 0) return 0.4;
  const norm = Math.max(0, Math.min(0.999, baseTimeSec / baseDurationSec));
  const fIdx = norm * (envelope.length - 1);
  const i0 = Math.floor(fIdx);
  const i1 = Math.min(envelope.length - 1, i0 + 1);
  const frac = fIdx - i0;
  return envelope[i0] * (1 - frac) + envelope[i1] * frac;
}

function getFontDeclaration(style: FontStyle, sizePx: number): string {
  const s = Math.round(sizePx);
  switch (style) {
    case 'serif-flourish':
      return `800 ${s}px "Cinzel", "Playfair Display", Georgia, serif`;
    case 'condensed-italic':
      return `italic 800 ${Math.round(s * 1.18)}px "Barlow Condensed", "Archivo Black", sans-serif`;
    case 'heavy-impact':
      return `900 ${Math.round(s * 0.96)}px "Archivo Black", "Syne", sans-serif`;
    case 'extended':
    default:
      return `800 ${Math.round(s * 0.92)}px "Syne", "Outfit", sans-serif`;
  }
}

function getTonePalette(
  tone: TimelineScene['tone'],
  theme: ThemePreset,
): { fill: string; glow: string } {
  if (tone === 'secondary') {
    return { fill: theme.secondaryColor, glow: theme.secondaryGlow };
  }
  if (tone === 'white') {
    return { fill: '#f8fafc', glow: theme.primaryGlow };
  }
  return { fill: theme.primaryColor, glow: theme.primaryGlow };
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  style: FontStyle,
  maxWidth: number,
  targetSize: number,
): number {
  let size = targetSize;
  const minSize = targetSize * 0.42;
  while (size > minSize) {
    ctx.font = getFontDeclaration(style, size);
    const width = ctx.measureText(text).width;
    if (width <= maxWidth) break;
    size -= Math.max(2, targetSize * 0.05);
  }
  return size;
}

/**
 * Draws layered cinematic background environments (Smoke & Light Beams, Bokeh Depth,
 * Anamorphic Haze, or Horizon Pulse) reacted to live voice energy.
 */
function drawCinematicBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  audioEnergy: number,
  theme: ThemePreset,
  bgStyle: CinematicBgStyle,
  isSecondaryGlow: boolean,
  dimFactor: number,
) {
  ctx.save();
  // Deep cinema base gradient (never flat dead black)
  const bgGrad = ctx.createLinearGradient(0, 0, width * 0.25, height);
  bgGrad.addColorStop(0, '#020204');
  bgGrad.addColorStop(0.45, theme.bgBase);
  bgGrad.addColorStop(1, '#030103');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Drifting volumetric smoke/nebula clouds (shared cinematic foundation)
  const cloudCount = bgStyle === 'smoke-beams' ? 5 : 3;
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < cloudCount; i++) {
    const phase = i * 2.1 + time * (0.18 + i * 0.04);
    const cx = width * (0.5 + Math.sin(phase * 0.7) * 0.34);
    const cy = height * (0.48 + Math.cos(phase * 0.55 + i) * 0.28);
    const radius = width * (0.48 + (i % 2) * 0.28 + audioEnergy * 0.14);

    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    const col =
      i % 2 === 0
        ? isSecondaryGlow
          ? theme.bgGlowSecondary
          : theme.bgGlowPrimary
        : isSecondaryGlow
          ? theme.bgGlowPrimary
          : theme.bgGlowSecondary;
    g.addColorStop(0, col);
    g.addColorStop(0.55, 'rgba(20,6,10,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0)');

    ctx.globalAlpha = (bgStyle === 'smoke-beams' ? 0.34 : 0.24) * (0.7 + audioEnergy * 0.35) * dimFactor;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  // Style-specific cinematic hero layers
  if (bgStyle === 'smoke-beams') {
    // Diagonal volumetric god-rays / spotlight beams sweeping softly through haze
    for (let i = 0; i < 3; i++) {
      const sway = Math.sin(time * 0.35 + i * 1.9) * 0.18;
      const beamX = width * (0.18 + i * 0.32 + sway);
      const beamW = width * (0.22 + (i === 1 ? 0.12 : 0));

      ctx.save();
      ctx.translate(beamX, -height * 0.12);
      ctx.rotate(-0.24 + i * 0.22 + sway * 0.45);
      const beamGrad = ctx.createLinearGradient(0, 0, 0, height * 1.35);
      beamGrad.addColorStop(0, i === 1 ? theme.secondaryColor : theme.primaryColor);
      beamGrad.addColorStop(0.5, i === 1 ? theme.bgGlowSecondary : theme.bgGlowPrimary);
      beamGrad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.globalAlpha = (0.09 + audioEnergy * 0.08) * dimFactor;
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(-beamW * 0.16, 0);
      ctx.lineTo(beamW * 0.16, 0);
      ctx.lineTo(beamW * 0.92, height * 1.35);
      ctx.lineTo(-beamW * 0.92, height * 1.35);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  } else if (bgStyle === 'bokeh-depth') {
    // Soft out-of-focus cinematic lens bokeh orbs drifting in depth
    for (const orb of BOKEH_ORBS) {
      const ox = (((orb.x + time * orb.speedX) % 1) + 1) % 1;
      const oy = (((orb.y + time * orb.speedY) % 1) + 1) % 1;
      const rad = orb.r * width * (0.92 + audioEnergy * 0.16);
      const pulse = 0.65 + 0.35 * Math.sin(time * 1.4 + orb.phase);

      const bg = ctx.createRadialGradient(
        ox * width,
        oy * height,
        rad * 0.08,
        ox * width,
        oy * height,
        rad,
      );
      const tint = orb.isSecondary ? theme.secondaryColor : theme.primaryColor;
      bg.addColorStop(0, 'rgba(255,255,255,0.16)');
      bg.addColorStop(0.45, tint);
      bg.addColorStop(0.86, 'rgba(0,0,0,0.06)');
      bg.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.globalAlpha = (0.14 + audioEnergy * 0.09) * pulse * dimFactor;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(ox * width, oy * height, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (bgStyle === 'anamorphic-haze') {
    // Sweeping horizontal cinema lens flares & atmospheric bands
    const bandCount = 4;
    for (let i = 0; i < bandCount; i++) {
      const yPos = height * (0.22 + i * 0.19 + Math.sin(time * 0.55 + i) * 0.04);
      const bh = height * (0.045 + (i % 2) * 0.035);
      const g = ctx.createLinearGradient(0, yPos, width, yPos);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.35, i % 2 === 0 ? theme.primaryColor : theme.secondaryColor);
      g.addColorStop(0.5, 'rgba(255,255,255,0.65)');
      g.addColorStop(0.65, i % 2 === 0 ? theme.primaryColor : theme.secondaryColor);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = (0.09 + audioEnergy * 0.1) * dimFactor;
      ctx.fillStyle = g;
      ctx.fillRect(0, yPos - bh / 2, width, bh);
    }
  } else if (bgStyle === 'horizon-pulse') {
    // Dramatic moody stage spotlight from below with subtle perspective lines
    const horizonY = height * 0.72;
    const floorGlow = ctx.createRadialGradient(
      width * 0.5,
      horizonY,
      width * 0.04,
      width * 0.5,
      horizonY,
      width * (0.78 + audioEnergy * 0.2),
    );
    floorGlow.addColorStop(0, isSecondaryGlow ? theme.secondaryColor : theme.primaryColor);
    floorGlow.addColorStop(0.35, isSecondaryGlow ? theme.bgGlowSecondary : theme.bgGlowPrimary);
    floorGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = (0.34 + audioEnergy * 0.2) * dimFactor;
    ctx.fillStyle = floorGlow;
    ctx.fillRect(0, height * 0.35, width, height * 0.65);

    // Subtle cinema floor horizon line
    ctx.globalAlpha = (0.3 + audioEnergy * 0.25) * dimFactor;
    const hLine = ctx.createLinearGradient(0, horizonY, width, horizonY);
    hLine.addColorStop(0, 'rgba(0,0,0,0)');
    hLine.addColorStop(0.5, '#ffffff');
    hLine.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = hLine;
    ctx.fillRect(0, horizonY - 1, width, 2);

    // Subtle radiating depth perspective lines below horizon
    ctx.strokeStyle = isSecondaryGlow ? theme.secondaryColor : theme.primaryColor;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.14 * dimFactor;
    const rays = 8;
    for (let i = -rays; i <= rays; i++) {
      ctx.beginPath();
      ctx.moveTo(width * 0.5 + i * width * 0.04, horizonY);
      ctx.lineTo(width * 0.5 + i * width * 0.22, height);
      ctx.stroke();
    }
  }

  // Central focal breathing aura behind active typography
  const glowRadius = width * (0.64 + audioEnergy * 0.34);
  const primaryGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    width * 0.04,
    width * 0.5,
    height * 0.5,
    glowRadius,
  );
  primaryGrad.addColorStop(0, isSecondaryGlow ? theme.bgGlowSecondary : theme.bgGlowPrimary);
  primaryGrad.addColorStop(0.58, 'rgba(18,4,8,0.22)');
  primaryGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = (0.48 + audioEnergy * 0.42) * dimFactor;
  ctx.fillStyle = primaryGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle floating embers/dust motes
  ctx.fillStyle = theme.particleColor;
  for (let i = 0; i < PARTICLES.length; i++) {
    const p = PARTICLES[i];
    const px = (((p.x + Math.sin(time * 0.9 + p.phase) * 0.03 + time * p.driftX) % 1) + 1) % 1;
    const py = (((p.y - time * p.speedY) % 1) + 1) % 1;
    const flicker = 0.6 + 0.4 * Math.sin(time * 3.1 + p.phase);
    ctx.globalAlpha = p.alpha * flicker * (0.65 + audioEnergy * 0.5) * dimFactor;
    ctx.beginPath();
    ctx.arc(px * width, py * height, p.r * (width / 720), 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle top/bottom cinema film bar shading (very soft, atmospheric)
  ctx.globalCompositeOperation = 'source-over';
  const topFade = ctx.createLinearGradient(0, 0, 0, height * 0.16);
  topFade.addColorStop(0, 'rgba(0,0,0,0.68)');
  topFade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 1;
  ctx.fillStyle = topFade;
  ctx.fillRect(0, 0, width, height * 0.16);

  const botFade = ctx.createLinearGradient(0, height * 0.84, 0, height);
  botFade.addColorStop(0, 'rgba(0,0,0,0)');
  botFade.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = botFade;
  ctx.fillRect(0, height * 0.84, width, height * 0.16);

  ctx.restore();
}

function drawFilmGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
) {
  const grain = getGrainCanvas();
  if (!grain) return;
  const pattern = ctx.createPattern(grain, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = 0.28;
  const ox = Math.floor((time * 60) % 160);
  const oy = Math.floor((time * 43) % 160);
  ctx.translate(-ox, -oy);
  ctx.fillStyle = pattern;
  ctx.fillRect(ox, oy, width, height);
  ctx.restore();
}

function drawSwashFlourish(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfWordW: number,
  fontSize: number,
  dir: TimelineScene['flourishDir'],
  progress: number,
  color: string,
  glow: string,
) {
  if (dir === 'none' || progress <= 0.02) return;
  const p = easeOutCubic(Math.min(1, progress * 1.25));
  const tailLen = Math.max(fontSize * 1.15, halfWordW * 0.95) * p;
  const yTop = cy - fontSize * 0.34;
  const yBot = cy + fontSize * 0.32;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.shadowColor = glow;
  ctx.shadowBlur = fontSize * 0.24;

  const drawArm = (sign: 1 | -1, yAnchor: number) => {
    const startX = cx + sign * (halfWordW * 0.62);
    const endX = startX + sign * tailLen;
    const ctrlX = startX + sign * tailLen * 0.55;
    const ctrlY = yAnchor + (yAnchor < cy ? -fontSize * 0.08 : fontSize * 0.08);

    const grad = ctx.createLinearGradient(startX, yAnchor, endX, yAnchor);
    grad.addColorStop(0, color);
    grad.addColorStop(0.65, color);
    grad.addColorStop(1, 'rgba(255,255,255,0.0)');

    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(1.5, fontSize * 0.032);
    ctx.beginPath();
    ctx.moveTo(startX, yAnchor);
    ctx.quadraticCurveTo(ctrlX, ctrlY, endX, yAnchor);
    ctx.stroke();

    const tipX = startX + sign * tailLen * 0.88;
    const tipR = Math.max(2, fontSize * 0.048) * (1 - p * 0.2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = color;
    ctx.shadowBlur = fontSize * 0.26;
    ctx.beginPath();
    ctx.arc(tipX, yAnchor, tipR, 0, Math.PI * 2);
    ctx.fill();
  };

  if (dir === 'right' || dir === 'both') drawArm(1, yTop);
  if (dir === 'left' || dir === 'both') drawArm(-1, yBot);
  ctx.restore();
}

function drawMotionStreak(
  ctx: CanvasRenderingContext2D,
  width: number,
  cy: number,
  fontSize: number,
  alpha: number,
  color: string,
  progress: number,
) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'screen';

  const bandH = fontSize * 0.72;
  const shiftX = (1 - easeOutExpo(progress)) * width * 0.22;
  const grad = ctx.createLinearGradient(0, cy, width, cy);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.28, color);
  grad.addColorStop(0.5, '#ffffff');
  grad.addColorStop(0.72, color);
  grad.addColorStop(1, 'rgba(0,0,0,0)');

  ctx.fillStyle = grad;
  ctx.fillRect(shiftX - width * 0.1, cy - bandH * 0.14, width * 1.2, bandH * 0.28);

  ctx.globalAlpha = alpha * 0.9;
  ctx.fillRect(0, cy - 1.5, width, 3);
  ctx.restore();
}

function drawFlashTransition(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  intensity: number,
  theme: ThemePreset,
) {
  if (intensity <= 0.01) return;
  ctx.save();
  const grad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.49,
    0,
    width * 0.5,
    height * 0.49,
    Math.max(width, height) * 0.68,
  );
  grad.addColorStop(0, `rgba(255,255,255,${Math.min(0.95, intensity * 1.1)})`);
  grad.addColorStop(0.28, theme.flashTint);
  grad.addColorStop(0.7, 'rgba(120,10,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');

  ctx.globalAlpha = Math.min(1, intensity);
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = `rgba(255,255,255,${intensity * 0.72})`;
  const smearH = height * (0.04 + intensity * 0.14);
  ctx.fillRect(0, height * 0.48 - smearH / 2, width, smearH);
  ctx.restore();
}

/**
 * Clean text-only watermark (no Instagram logo/icon).
 */
function drawCleanTextWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  handle: string,
  alpha: number,
) {
  const clean = handle.trim();
  if (!clean || alpha <= 0.02) return;

  ctx.save();
  ctx.globalAlpha = alpha * 0.48;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = `500 ${Math.round(width * 0.026)}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(clean, width * 0.5, height * 0.91);
  ctx.restore();
}

export function renderKineticFrame(opts: RenderFrameOptions): TimelineScene | null {
  const {
    ctx,
    width,
    height,
    baseTimeSec,
    baseDurationSec,
    scenes,
    envelope,
    theme,
    bgStyle,
    handle,
    showOutroHandle,
  } = opts;

  const audioEnergy = sampleEnvelope(envelope, baseTimeSec, baseDurationSec);

  // Determine active scene
  let activeScene: TimelineScene | null = null;
  let activeIdx = -1;
  for (let i = 0; i < scenes.length; i++) {
    if (baseTimeSec >= scenes[i].startSec && baseTimeSec < scenes[i].endSec) {
      activeScene = scenes[i];
      activeIdx = i;
      break;
    }
  }
  if (!activeScene && scenes.length > 0 && baseTimeSec >= scenes[scenes.length - 1].startSec) {
    activeScene = scenes[scenes.length - 1];
    activeIdx = scenes.length - 1;
  }

  const prevScene = activeIdx > 0 ? scenes[activeIdx - 1] : null;
  const sceneLocalSec = activeScene ? Math.max(0, baseTimeSec - activeScene.startSec) : 0;
  const sceneT = activeScene
    ? Math.max(0, Math.min(1, sceneLocalSec / Math.max(0.1, activeScene.durationSec)))
    : 0;

  // Clean cinematic fade-out in final ~0.85s (no Instagram logo!)
  const outroStart = Math.max(baseDurationSec - 0.9, baseDurationSec * 0.9);
  const outroAlpha =
    showOutroHandle && baseTimeSec > outroStart
      ? easeOutCubic((baseTimeSec - outroStart) / Math.max(0.1, baseDurationSec - outroStart))
      : 0;

  const isSecondaryGlow = activeScene?.tone === 'secondary';

  // 1. Cinematic Multi-Layer Background Theme
  drawCinematicBackground(
    ctx,
    width,
    height,
    baseTimeSec,
    audioEnergy,
    theme,
    bgStyle,
    isSecondaryGlow,
    1 - outroAlpha * 0.72,
  );

  // 2. Clean text-only handle watermark (zero Instagram icons)
  drawCleanTextWatermark(ctx, width, height, handle, 1 - outroAlpha * 0.4);

  // 3. Render Active Kinetic Typography Scene
  if (activeScene) {
    const cx = width * 0.5;
    const cy = height * 0.5 + activeScene.offsetY * (height / 1280);
    const maxTextWidth = width * 0.84;
    const baseTargetSize = width * 0.165;
    const palette = getTonePalette(activeScene.tone, theme);

    const inEase = easeOutExpo(Math.min(1, sceneLocalSec / 0.19));
    const exitStart = 0.82;
    const outEase = sceneT > exitStart ? (sceneT - exitStart) / (1 - exitStart) : 0;

    let scale = 1.18 - 0.18 * inEase;
    if (activeScene.effect === 'glow-pop' || activeScene.effect === 'flash-burst') {
      scale = 0.82 + 0.22 * inEase - 0.04 * easeOutCubic(Math.min(1, sceneT * 1.6));
    }
    scale += outEase * 0.08 + audioEnergy * 0.03;

    const alpha = Math.min(1, sceneLocalSec / 0.065) * (1 - outEase * 0.45) * (1 - outroAlpha * 0.85);
    const mainFontSize = fitFontSize(ctx, activeScene.word, activeScene.fontStyle, maxTextWidth, baseTargetSize);

    // Subtle faded echo of the previous scene behind current word
    if (prevScene && sceneT < 0.75) {
      ctx.save();
      const prevAlpha = (1 - sceneT / 0.75) * 0.16 * (1 - outroAlpha);
      ctx.globalAlpha = prevAlpha;
      ctx.translate(cx, cy + mainFontSize * 0.16);
      ctx.font = getFontDeclaration(prevScene.fontStyle, mainFontSize * 0.78);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = getTonePalette(prevScene.tone, theme).fill;
      ctx.fillText(prevScene.word, 0, 0);
      ctx.restore();
    }

    if (activeScene.effect === 'streak-sweep' || activeScene.effect === 'flash-burst') {
      const streakAlpha = (1 - Math.min(1, sceneT * 2.2)) * 0.75 * (1 - outroAlpha);
      drawMotionStreak(ctx, width, cy, mainFontSize, streakAlpha, palette.glow, sceneT);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((activeScene.rotationDeg * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (activeScene.topLabel) {
      const topSize = Math.round(mainFontSize * 0.34);
      const topY = -mainFontSize * 0.62 - (1 - inEase) * 14;
      ctx.save();
      ctx.font = `800 ${topSize}px "Syne", "Barlow Condensed", sans-serif`;
      ctx.fillStyle = activeScene.tone === 'primary' ? '#f8fafc' : theme.primaryColor;
      ctx.shadowColor = theme.primaryGlow;
      ctx.shadowBlur = topSize * 0.55;
      ctx.globalAlpha = alpha * 0.92;
      ctx.fillText(activeScene.topLabel, 0, topY);
      ctx.restore();
    }

    if (activeScene.bottomEcho) {
      const botSize = Math.round(mainFontSize * 0.42);
      const botY = mainFontSize * 0.62 + (1 - inEase) * 16;
      ctx.save();
      ctx.font = `800 ${botSize}px "Syne", "Barlow Condensed", sans-serif`;
      ctx.fillStyle = activeScene.tone === 'secondary' ? theme.primaryColor : '#f8fafc';
      ctx.shadowColor = theme.primaryGlow;
      ctx.shadowBlur = botSize * 0.65;
      ctx.globalAlpha = alpha * 0.88;
      ctx.fillText(activeScene.bottomEcho, 0, botY);
      ctx.restore();
    }

    if (activeScene.effect === 'stack-echo') {
      ctx.save();
      ctx.font = getFontDeclaration('extended', mainFontSize * 0.44);
      ctx.fillStyle = '#fef08a';
      ctx.shadowColor = theme.primaryGlow;
      ctx.shadowBlur = mainFontSize * 0.32;
      ctx.globalAlpha = alpha * 0.78;
      ctx.fillText(activeScene.word, 0, mainFontSize * 0.38);
      ctx.restore();
    }

    ctx.font = getFontDeclaration(activeScene.fontStyle, mainFontSize);
    const wordWidth = ctx.measureText(activeScene.word).width;

    if (activeScene.effect === 'rgb-split' || sceneLocalSec < 0.08) {
      const splitAmt =
        activeScene.effect === 'rgb-split'
          ? (Math.sin(sceneLocalSec * 36) * 0.5 + 0.5) * (width * 0.016) * (1 - sceneT * 0.55)
          : width * 0.014 * (1 - sceneLocalSec / 0.08);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = alpha * 0.72;
      ctx.fillStyle = theme.primaryColor;
      ctx.fillText(activeScene.word, -splitAmt, 0);
      ctx.fillStyle = theme.secondaryColor;
      ctx.fillText(activeScene.word, splitAmt, 0);
      ctx.restore();
    }

    // Outer neon bloom pass
    ctx.save();
    ctx.fillStyle = palette.fill;
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = mainFontSize * (0.4 + audioEnergy * 0.22);
    ctx.fillText(activeScene.word, 0, 0);
    ctx.restore();

    // Bright core fill pass
    ctx.save();
    const coreGrad = ctx.createLinearGradient(0, -mainFontSize * 0.5, 0, mainFontSize * 0.5);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.24, palette.fill);
    coreGrad.addColorStop(1, palette.fill);
    ctx.fillStyle = activeScene.tone === 'white' ? '#ffffff' : coreGrad;
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = mainFontSize * 0.14;
    ctx.fillText(activeScene.word, 0, 0);
    ctx.restore();

    drawSwashFlourish(
      ctx,
      0,
      0,
      wordWidth / 2,
      mainFontSize,
      activeScene.flourishDir,
      sceneT,
      palette.fill,
      palette.glow,
    );

    ctx.restore();

    const isFlashScene = activeScene.flashBefore || activeScene.effect === 'flash-burst';
    if (isFlashScene && sceneLocalSec < 0.34) {
      const flashStrength = Math.pow(1 - sceneLocalSec / 0.34, 1.8);
      drawFlashTransition(ctx, width, height, flashStrength, theme);
    }
  }

  // 4. Subtle cinematic film grain
  drawFilmGrain(ctx, width, height, baseTimeSec);

  // 5. Soft radial vignette to frame vertical 9:16 composition
  ctx.save();
  const vig = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    width * 0.24,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.62,
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.68)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // 6. Smooth cinematic fade-to-black outro (completely clean — NO Instagram icon!)
  if (outroAlpha > 0.02) {
    ctx.save();
    ctx.fillStyle = `rgba(3,2,4,${outroAlpha * 0.88})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return activeScene;
}
