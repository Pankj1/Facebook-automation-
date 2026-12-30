import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

export interface ServerScene {
  word: string;
  topLabel?: string;
  bottomEcho?: string;
  tone: 'primary' | 'secondary' | 'white';
  fontStyle: 'extended' | 'serif-flourish' | 'condensed-italic' | 'heavy-impact';
  effect: 'glow-pop' | 'streak-sweep' | 'stack-echo' | 'flash-burst' | 'rgb-split' | 'flourish-draw';
  weight: number;
  flashBefore?: boolean;
}

interface ServerThemeColors {
  bgDark: string;
  glowCore: string;
  primary: string;
  secondary: string;
  flash: string;
}

const SERVER_THEMES: Record<string, ServerThemeColors> = {
  'reference-crimson-cyan': {
    bgDark: '0x060103',
    glowCore: '0x590904',
    primary: '0xff2b1a',
    secondary: '0x2de2ff',
    flash: '0xff7a66',
  },
  'obsidian-gold': {
    bgDark: '0x070502',
    glowCore: '0x573406',
    primary: '0xffb703',
    secondary: '0xfff1cc',
    flash: '0xffd166',
  },
  'emerald-pulse': {
    bgDark: '0x020705',
    glowCore: '0x064e3b',
    primary: '0x10b981',
    secondary: '0x7dd3fc',
    flash: '0x6ee7b7',
  },
  'violet-ice': {
    bgDark: '0x050208',
    glowCore: '0x3b0764',
    primary: '0xd946ef',
    secondary: '0x38bdf8',
    flash: '0xf0abfc',
  },
};

const FONT_PATHS = {
  extended: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  serif: '/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf',
  condensed: '/usr/share/fonts/truetype/liberation/LiberationSansNarrow-BoldItalic.ttf',
  impact: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
};

function resolveFont(style: ServerScene['fontStyle']): string {
  const candidate =
    style === 'serif-flourish'
      ? FONT_PATHS.serif
      : style === 'condensed-italic'
        ? FONT_PATHS.condensed
        : style === 'heavy-impact'
          ? FONT_PATHS.impact
          : FONT_PATHS.extended;
  if (fs.existsSync(candidate)) return candidate;
  return FONT_PATHS.extended;
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function runCommand(bin: string, args: string[], timeoutMs = 90_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { shell: false });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`${bin} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    proc.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`${bin} exited with code ${code}: ${stderr.slice(-500)}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function getAudioDurationSec(wavPath: string): Promise<number> {
  try {
    const out = await runCommand(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        wavPath,
      ],
      15_000,
    );
    const val = Number(out.trim());
    if (Number.isFinite(val) && val > 0.5) return val;
  } catch {
    // Fallback below
  }
  return 14;
}

function buildAtempoChain(speed: number): string {
  const safe = Math.max(0.5, Math.min(3.0, Number(speed) || 1.3));
  if (safe <= 2.0) return `atempo=${safe.toFixed(3)}`;
  return `atempo=2.0,atempo=${(safe / 2.0).toFixed(3)}`;
}

export interface ServerRenderOptions {
  wavBuffer: Buffer;
  scenes: ServerScene[];
  speed: number;
  themeId: string;
  includeBeat: boolean;
  watermarkText?: string;
}

/**
 * Headless server-side 9:16 H.264/AAC MP4 renderer using FFmpeg.
 * Powers 24/7 automated Facebook Reels & Story generation with zero browser dependency.
 */
export async function renderReelMp4OnServer(opts: ServerRenderOptions): Promise<{
  mp4Buffer: Buffer;
  durationSec: number;
}> {
  const { wavBuffer, scenes, speed, themeId, includeBeat, watermarkText = '' } = opts;
  const safeSpeed = Math.max(0.8, Math.min(2.0, Number(speed) || 1.3));
  const theme = SERVER_THEMES[themeId] || SERVER_THEMES['reference-crimson-cyan'];
  const width = 720;
  const height = 1280;
  const fps = 30;

  const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-job-'));
  try {
    const wavPath = path.join(jobDir, 'voice.wav');
    const outPath = path.join(jobDir, 'output.mp4');
    fs.writeFileSync(wavPath, wavBuffer);

    const baseDuration = await getAudioDurationSec(wavPath);
    const finalDuration = Math.max(3.5, Math.min(60, baseDuration / safeSpeed));

    // Compute beat timestamps inside finalDuration (already scaled to 1.3x!)
    const safeScenes = scenes.length > 0 ? scenes : [{ word: 'FOCUS', tone: 'primary' as const, fontStyle: 'extended' as const, effect: 'glow-pop' as const, weight: 1 }];
    const totalWeight = safeScenes.reduce((acc, s) => acc + Math.max(0.5, s.weight || 1), 0);

    const filterParts: string[] = [];
    // Cinematic layered dark ambient base with subtle breathing brightness & vignette
    filterParts.push(
      `color=c=${theme.bgDark}:s=${width}x${height}:r=${fps}:d=${finalDuration.toFixed(3)}[bg0]`,
    );
    // Warm soft center cinematic glow box blurred heavily to imitate volumetric nebula
    filterParts.push(
      `[bg0]drawbox=x=110:y=360:w=500:h=560:color=${theme.glowCore}@0.75:t=fill,avgblur=sizeX=120:sizeY=140,eq=brightness='0.04*sin(t*2.4)':saturation=1.28:eval=frame[base]`,
    );

    let currentLabel = 'base';
    let step = 0;

    // Subtle horizontal cinema flare line pulsing across center depth
    const nextFlare = `v${++step}`;
    filterParts.push(
      `[${currentLabel}]drawbox=x=0:y=638:w=${width}:h=3:color=${theme.secondary}@0.18:t=fill[${nextFlare}]`,
    );
    currentLabel = nextFlare;

    // Build timed drawtext layers for every kinetic word
    let cursor = 0;
    for (let i = 0; i < safeScenes.length; i++) {
      const sc = safeScenes[i];
      const dur = Math.max(0.28, (Math.max(0.5, sc.weight || 1) / totalWeight) * finalDuration);
      const tStart = cursor;
      const tEnd = i === safeScenes.length - 1 ? finalDuration : Math.min(finalDuration, cursor + dur);
      cursor = tEnd;

      const wordText = String(sc.word || '').trim().toUpperCase().slice(0, 26);
      if (!wordText) continue;

      const txtFile = path.join(jobDir, `w_${i}.txt`);
      fs.writeFileSync(txtFile, wordText, 'utf8');
      const escapedTxt = escapeFilterPath(txtFile);
      const fontFile = escapeFilterPath(resolveFont(sc.fontStyle));

      const colorHex =
        sc.tone === 'secondary'
          ? theme.secondary
          : sc.tone === 'white'
            ? '0xf8fafc'
            : theme.primary;
      const glowHex = sc.tone === 'secondary' ? theme.secondary : theme.primary;

      // Dynamic font sizing so long words stay crisp inside 720px portrait frame
      const baseSize = wordText.length <= 5 ? 116 : wordText.length <= 8 ? 92 : wordText.length <= 12 ? 70 : 54;
      const enableExpr = `between(t,${tStart.toFixed(3)},${tEnd.toFixed(3)})`;
      const slideY = `(h-text_h)/2+if(lt(t-${tStart.toFixed(3)},0.12),18*(1-(t-${tStart.toFixed(3)})/0.12),0)`;

      // Explosive flash drop transition on midpoint/climax scenes
      if (sc.flashBefore || sc.effect === 'flash-burst') {
        const fLabel = `v${++step}`;
        const fEnd = Math.min(tEnd, tStart + 0.16);
        filterParts.push(
          `[${currentLabel}]drawbox=x=0:y=0:w=${width}:h=${height}:color=${theme.flash}@0.42:t=fill:enable='between(t,${tStart.toFixed(3)},${fEnd.toFixed(3)})'[${fLabel}]`,
        );
        currentLabel = fLabel;
      }

      // Optional top stacked label (like "BHOLI" above "MASTI")
      if (sc.topLabel && sc.topLabel.trim()) {
        const topFile = path.join(jobDir, `t_${i}.txt`);
        fs.writeFileSync(topFile, sc.topLabel.trim().toUpperCase().slice(0, 22), 'utf8');
        const topLbl = `v${++step}`;
        const topColor = sc.tone === 'primary' ? '0xf8fafc' : theme.primary;
        filterParts.push(
          `[${currentLabel}]drawtext=fontfile='${escapeFilterPath(FONT_PATHS.extended)}':textfile='${escapeFilterPath(topFile)}':fontsize=34:fontcolor=${topColor}@0.92:x=(w-text_w)/2:y=(h/2)-${Math.round(baseSize * 0.92)}:enable='${enableExpr}'[${topLbl}]`,
        );
        currentLabel = topLbl;
      }

      // Soft neon shadow/halo pass behind hero word
      const haloLbl = `v${++step}`;
      filterParts.push(
        `[${currentLabel}]drawtext=fontfile='${fontFile}':textfile='${escapedTxt}':fontsize=${baseSize}:fontcolor=${glowHex}@0.38:borderw=10:bordercolor=${glowHex}@0.28:x=(w-text_w)/2:y='${slideY}':enable='${enableExpr}'[${haloLbl}]`,
      );
      currentLabel = haloLbl;

      // Crisp hero word core pass
      const coreLbl = `v${++step}`;
      filterParts.push(
        `[${currentLabel}]drawtext=fontfile='${fontFile}':textfile='${escapedTxt}':fontsize=${baseSize}:fontcolor=${colorHex}:shadowcolor=${glowHex}@0.8:shadowx=0:shadowy=0:x=(w-text_w)/2:y='${slideY}':enable='${enableExpr}'[${coreLbl}]`,
      );
      currentLabel = coreLbl;

      // Optional bottom echo word (like "NAZAR" below "SE")
      if (sc.bottomEcho && sc.bottomEcho.trim()) {
        const botFile = path.join(jobDir, `b_${i}.txt`);
        fs.writeFileSync(botFile, sc.bottomEcho.trim().toUpperCase().slice(0, 22), 'utf8');
        const botLbl = `v${++step}`;
        const botColor = sc.tone === 'secondary' ? theme.primary : '0xf8fafc';
        filterParts.push(
          `[${currentLabel}]drawtext=fontfile='${escapeFilterPath(FONT_PATHS.extended)}':textfile='${escapeFilterPath(botFile)}':fontsize=38:fontcolor=${botColor}@0.85:x=(w-text_w)/2:y=(h/2)+${Math.round(baseSize * 0.56)}:enable='${enableExpr}'[${botLbl}]`,
        );
        currentLabel = botLbl;
      }
    }

    // Optional clean text-only watermark (zero Instagram icons!)
    const cleanWm = watermarkText.trim().slice(0, 32);
    if (cleanWm) {
      const wmFile = path.join(jobDir, 'wm.txt');
      fs.writeFileSync(wmFile, cleanWm, 'utf8');
      const wmLbl = `v${++step}`;
      filterParts.push(
        `[${currentLabel}]drawtext=fontfile='${escapeFilterPath(FONT_PATHS.extended)}':textfile='${escapeFilterPath(wmFile)}':fontsize=20:fontcolor=0xffffff@0.48:x=(w-text_w)/2:y=h-120[${wmLbl}]`,
      );
      currentLabel = wmLbl;
    }

    // Final smooth cinematic fade-out
    const fadeOutStart = Math.max(0.2, finalDuration - 0.65);
    const vFinal = 'vfinal';
    filterParts.push(
      `[${currentLabel}]fade=t=in:st=0:d=0.2,fade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.65,format=yuv420p[${vFinal}]`,
    );

    // Audio chain: speed up Gemini voice to 1.3x + optional subtle deep cinematic pulse
    const tempoChain = buildAtempoChain(safeSpeed);
    if (includeBeat) {
      filterParts.push(
        `[0:a]${tempoChain},volume=1.18[voice]`,
      );
      filterParts.push(
        `aevalsrc='0.14*sin(2*PI*55*t)*pow(max(0,sin(PI*t*1.9)),4)':s=24000:d=${finalDuration.toFixed(3)}[beat]`,
      );
      filterParts.push(
        `[voice][beat]amix=inputs=2:duration=first:dropout_transition=0.2,alimiter=limit=0.95[afinal]`,
      );
    } else {
      filterParts.push(`[0:a]${tempoChain},volume=1.15,alimiter=limit=0.95[afinal]`);
    }

    const args = [
      '-y',
      '-i',
      wavPath,
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      `[${vFinal}]`,
      '-map',
      '[afinal]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-t',
      finalDuration.toFixed(3),
      outPath,
    ];

    await runCommand('ffmpeg', args, 120_000);
    const mp4Buffer = fs.readFileSync(outPath);
    return { mp4Buffer, durationSec: finalDuration };
  } finally {
    fs.rmSync(jobDir, { recursive: true, force: true });
  }
}
