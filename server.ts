import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import type {
  AiGrowthStrategy,
  AutomationConfig,
  AutomationMode,
  RunJobStatus,
  ScheduledSlot,
  SlotPageResult,
  TrackedReelInsight,
} from './server/automationTypes.ts';
import {
  ALL_MOTIVATIONAL_TOPICS,
  FACEBOOK_SAFE_CONTENT_RULES,
  MOTIVATIONAL_CATEGORIES,
} from './server/motivationalTopics.ts';
import {
  appendLog,
  decryptToken,
  encryptToken,
  generateDailyRandomSlots,
  getDateKeyInTimezone,
  loadAutomationState,
  maskToken,
  saveAutomationState,
  toPublicState,
} from './server/store.ts';
import {
  diagnosePageToken,
  fetchPageReelInsights,
  fetchPagesFromAccessToken,
  publishReelToPage,
  verifySinglePageToken,
} from './server/facebookPublisher.ts';
import {
  renderReelMp4OnServer,
  type ServerScene,
} from './server/videoRenderer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared Gemini client for Growth Brain, Script & Caption generation
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const app = express();

// CORS + OPTIONS preflight support for all API routes
app.use('/api', (req, res, next) => {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  if (req.path !== '/automation/preview-mp4') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '4mb' }));

// Runtime automation state
let runtimeStatus: AutomationMode = 'idle';
let runtimeDetail = 'Gemini Growth AI watching 8:00 AM – 10:00 PM window';
let isJobLocked = false;
let topicCursor = 0;

let lastRunJob: RunJobStatus = {
  jobId: '',
  status: 'idle',
  startedAtIso: null,
  completedAtIso: null,
  detail: '',
  reelsCount: 0,
  failedCount: 0,
  error: null,
  pageResults: [],
};

function extractErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 500,
      message:
        'GEMINI_API_KEY is not configured. Open Settings > Secrets to verify your API key.',
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message:
        'Gemini API key could not be verified. Please check your key in Settings > Secrets.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Gemini API quota limit reached. Please wait a moment and try again, or check your billing plan in Settings > Secrets.',
    };
  }
  return { status: 500, message: raw || 'Unexpected server error.' };
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const retryable = msg.includes('503') || msg.includes('unavailable') || msg.includes('timeout');
      if (!retryable || i === maxAttempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

/**
 * Pulls live Reel insights (plays, reach, likes, comments) from all enabled connected Facebook pages.
 */
async function syncAllPagesInsights(): Promise<TrackedReelInsight[]> {
  const state = loadAutomationState();
  const enabledPages = state.pages.filter((p) => p.enabled);
  if (enabledPages.length === 0) return state.trackedReels;

  const collected: TrackedReelInsight[] = [];
  for (const page of enabledPages) {
    try {
      const token = decryptToken(page.encryptedToken);
      const reels = await fetchPageReelInsights(page.id, token, page.name);
      collected.push(...reels);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(state, 'warning', `Insights sync skipped for ${page.name}: ${msg}`, {
        pageName: page.name,
      });
    }
  }

  if (collected.length > 0) {
    // Deduplicate by videoId and sort by highest rank score
    const map = new Map<string, TrackedReelInsight>();
    for (const r of collected) map.set(r.videoId, r);
    state.trackedReels = Array.from(map.values())
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 60);
    state.lastInsightsSyncIso = new Date().toISOString();
    appendLog(
      state,
      'info',
      `Synced real Facebook Reels insights for ${state.trackedReels.length} reel(s) across ${enabledPages.length} page(s).`,
    );
    saveAutomationState(state);
  } else {
    state.lastInsightsSyncIso = new Date().toISOString();
    saveAutomationState(state);
  }

  return state.trackedReels;
}

/**
 * Gemini Autonomous Growth Brain:
 * Reads real Facebook Page ranking data and autonomously decides the NEXT winning Reel
 * (topic, hook angle, emotional voice, color theme, and reasoning) to grow all connected pages.
 */
const THEME_POOL = [
  'reference-crimson-cyan',
  'obsidian-gold',
  'emerald-pulse',
  'violet-ice',
] as const;

const VOICE_POOL: Array<'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr'> = [
  'Fenrir',
  'Charon',
  'Puck',
  'Kore',
  'Zephyr',
];

function getTopicPoolForConfig(config: AutomationConfig): string[] {
  const custom = (config.autoTopics || []).map((t) => t.trim()).filter(Boolean);
  if (config.topicMode === 'pool' && custom.length > 0) {
    return custom;
  }
  return Array.from(new Set([...ALL_MOTIVATIONAL_TOPICS, ...custom]));
}

function pickUniqueFallbackTopic(
  pool: string[],
  avoidList: string[],
  seedIndex: number,
): string {
  const normalizedAvoid = new Set(avoidList.map((t) => t.trim().toLowerCase()));
  const fresh = pool.filter((t) => !normalizedAvoid.has(t.trim().toLowerCase()));
  const source = fresh.length > 0 ? fresh : pool;
  if (source.length === 0) {
    return 'Khamoshi se mehnat karo aur result se shor machao';
  }
  return source[(seedIndex + Math.floor(Math.random() * source.length)) % source.length];
}

async function decideNextReelStrategyWithGemini(
  config: AutomationConfig,
  trackedReels: TrackedReelInsight[],
  pageNames: string[],
  recentTitles: string[],
  options?: {
    targetPageName?: string;
    avoidTopicsInBatch?: string[];
    avoidThemesInBatch?: string[];
    avoidVoicesInBatch?: string[];
  },
): Promise<AiGrowthStrategy> {
  const targetPage = options?.targetPageName?.trim();
  const avoidInBatch = options?.avoidTopicsInBatch || [];
  const avoidThemes = options?.avoidThemesInBatch || [];
  const avoidVoices = options?.avoidVoicesInBatch || [];

  // Prioritize insights from this specific page when building a unique per-page Reel
  const pageSpecificReels = targetPage
    ? trackedReels.filter((r) => r.pageName === targetPage)
    : trackedReels;
  const insightSource = pageSpecificReels.length > 0 ? pageSpecificReels : trackedReels;

  const topReels = insightSource.slice(0, 6).map((r) => ({
    page: r.pageName,
    title: r.title,
    plays: r.plays,
    reach: r.reach,
    likes: r.likes,
    comments: r.comments,
    rankScore: r.rankScore,
  }));

  const weakReels =
    insightSource.length > 6
      ? insightSource.slice(-4).map((r) => ({
          title: r.title,
          plays: r.plays,
          likes: r.likes,
          rankScore: r.rankScore,
        }))
      : [];

  const topicPool = getTopicPoolForConfig(config);
  // Sample a diverse spread so prompt stays compact while exposing every motivational category
  const sampledTopics = topicPool
    .slice()
    .sort(() => Math.random() - 0.5)
    .slice(0, 20);
  const categoryList = MOTIVATIONAL_CATEGORIES.map((c) => c.label);

  const systemInstruction = `You are the autonomous Facebook Growth Director creating a UNIQUE, ORIGINAL, Facebook-safe ${config.speed.toFixed(1)}x kinetic typography Reel${targetPage ? ` EXCLUSIVELY for the Facebook Page "${targetPage}"` : ` for creator pages: ${pageNames.join(', ') || 'Motivational Creator Pages'}`}.

Mission:
- Grow views, watch time, shares, and followers through high-retention, uplifting motivational Reels (Reels only — no stories).
- ${targetPage ? `This Reel MUST be completely different (different topic, different angle, different hook) from every other page's Reel in this batch!` : 'Choose a fresh scroll-stopping motivational topic.'}
- Topic Selection Mode: ${config.topicMode === 'pool' ? 'Prefer topics from the custom pool.' : `AUTO-SELECT across ALL motivational categories (${categoryList.join(', ')}). You have full freedom to invent a fresh angle or pick the strongest untouched motivational topic.`}
- Analyze the real Facebook Reels Insights below to see what hooks perform best, and double down on that winning emotion with a FRESH angle.
- STRICTLY AVOID repeating any topic in "Already Used in This Batch" or "Recently Posted".
- Prefer a visual themeId NOT in "Themes Already Used in Batch" from: "reference-crimson-cyan", "obsidian-gold", "emerald-pulse", "violet-ice".
- Prefer a voice NOT in "Voices Already Used in Batch" from: "Fenrir", "Charon", "Puck", "Kore", "Zephyr".
- Write in natural ${config.language}.
- Keep reasoning concise (1-2 sentences).

${FACEBOOK_SAFE_CONTENT_RULES}`;

  const prompt = `${targetPage ? `Target Facebook Page: ${targetPage}` : `Connected Pages: ${pageNames.join(', ') || 'Connected pages'}`}
Base Niche: ${config.nicheLabel} (${config.nicheTagline})
Language: ${config.language}
Motivational Categories Available: ${JSON.stringify(categoryList)}
Top Ranking Reels (Insights): ${JSON.stringify(topReels)}
Lower Performing Reels: ${JSON.stringify(weakReels)}
Already Used in This Batch (MUST BE COMPLETELY DIFFERENT): ${JSON.stringify(avoidInBatch)}
Themes Already Used in Batch (avoid if possible): ${JSON.stringify(avoidThemes)}
Voices Already Used in Batch (avoid if possible): ${JSON.stringify(avoidVoices)}
Recently Posted Titles/Topics (do not repeat): ${JSON.stringify(recentTitles.slice(0, 12))}
Sample Inspiration Topics (feel free to pick or invent a better original one): ${JSON.stringify(sampledTopics)}

Decide the single best UNIQUE, Facebook-safe motivational Reel strategy right now.`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            winningPattern: {
              type: 'string',
              description: 'Short insight summarizing which motivational emotion/style ranks best',
            },
            nextTopic: {
              type: 'string',
              description: 'Exact fresh, unique, Facebook-safe motivational topic chosen for this Reel',
            },
            angle: {
              type: 'string',
              description: 'Short scroll-stopping hook angle',
            },
            reasoning: {
              type: 'string',
              description: '1-2 clear sentences explaining why this topic is strong and safe',
            },
            nicheLabel: {
              type: 'string',
              description: 'Selected motivational category label (e.g. Self-Discipline, Comeback, Inner Strength)',
            },
            styleNote: {
              type: 'string',
              description: 'Voice delivery style instruction for TTS',
            },
            themeId: {
              type: 'string',
              enum: [
                'reference-crimson-cyan',
                'obsidian-gold',
                'emerald-pulse',
                'violet-ice',
              ],
            },
            voice: {
              type: 'string',
              enum: ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'],
            },
            avoidTopics: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: [
            'winningPattern',
            'nextTopic',
            'angle',
            'reasoning',
            'nicheLabel',
            'styleNote',
            'themeId',
            'voice',
            'avoidTopics',
          ],
        },
      },
    }),
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) throw new Error('Gemini Growth Brain returned an empty strategy.');
  const parsed = JSON.parse(rawJson);

  let pickedTheme = THEME_POOL.includes(parsed.themeId) ? parsed.themeId : config.themeId;
  if (avoidThemes.includes(pickedTheme)) {
    const unusedTheme = THEME_POOL.find((t) => !avoidThemes.includes(t));
    if (unusedTheme) pickedTheme = unusedTheme;
  }

  let pickedVoice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' = VOICE_POOL.includes(parsed.voice)
    ? parsed.voice
    : config.voice;
  if (avoidVoices.includes(pickedVoice)) {
    const unusedVoice = VOICE_POOL.find((v) => !avoidVoices.includes(v));
    if (unusedVoice) pickedVoice = unusedVoice;
  }

  const candidateTopic = String(parsed.nextTopic || '').trim();
  const duplicateInBatch = avoidInBatch.some(
    (t) => t.trim().toLowerCase() === candidateTopic.toLowerCase(),
  );
  const safeNextTopic =
    candidateTopic && !duplicateInBatch
      ? candidateTopic
      : pickUniqueFallbackTopic(topicPool, [...avoidInBatch, ...recentTitles], avoidInBatch.length);

  return {
    winningPattern: String(parsed.winningPattern || 'High-contrast discipline hooks').slice(0, 220),
    nextTopic: safeNextTopic.slice(0, 200),
    angle: String(parsed.angle || 'Strong curiosity opening').slice(0, 160),
    reasoning: String(parsed.reasoning || 'Picked for original growth and Facebook safety.').slice(0, 320),
    nicheLabel: String(parsed.nicheLabel || config.nicheLabel).slice(0, 80),
    styleNote: String(parsed.styleNote || config.styleNote).slice(0, 220),
    themeId: pickedTheme,
    voice: pickedVoice,
    avoidTopics: Array.isArray(parsed.avoidTopics)
      ? parsed.avoidTopics.map((x: unknown) => String(x)).slice(0, 6)
      : [],
    decidedAtIso: new Date().toISOString(),
  };
}

interface GeneratedScriptPayload {
  title: string;
  spokenText: string;
  caption: string;
  scenes: ServerScene[];
}

async function generateScriptWithGemini(params: {
  nicheLabel: string;
  nicheTagline: string;
  topic: string;
  angle?: string;
  targetPageName?: string;
  language: string;
  targetDurationSec: number;
  speed: number;
  sceneCount?: number;
}): Promise<GeneratedScriptPayload> {
  const safeSpeed = Math.min(2.0, Math.max(0.8, Number(params.speed) || 1.3));
  const safeFinalDuration = Math.min(35, Math.max(6, Number(params.targetDurationSec) || 15));
  const baseSec = Math.min(46, Math.max(8, Math.round(safeFinalDuration * safeSpeed)));
  const safeScenes = Math.min(
    34,
    Math.max(6, Number(params.sceneCount) || Math.round(safeFinalDuration * 1.05)),
  );
  const cleanTopic = String(params.topic || '').trim();

  const languageRule =
    params.language === 'hindi'
      ? 'Write spokenText in natural Hindi (Devanagari script) for expressive voiceover, and write display scene words in crisp Romanized Hinglish uppercase (so kinetic display fonts render razor sharp with swash tails and neon glow).'
      : params.language === 'english'
        ? 'Write both spokenText and scene words in crisp, rhythmic English.'
        : 'Write both spokenText and scene words in natural, emotional Romanized Hinglish (like "Khamoshi se mehnat karo, result khud shor machayega").';

  const systemInstruction = `You are a viral short-form reel script writer and Facebook growth strategist specializing in high-energy kinetic typography edits (1-2 punchy words per flash, dark moody cinematic aesthetic, rapid rhythmic cadence designed to play at ${safeSpeed.toFixed(1)}x speed).

Rules:
- ${languageRule}
- spokenText should read smoothly in ~${baseSec} seconds at 1x speed (about ${Math.round(baseSec * 2.15)} to ${Math.round(baseSec * 2.5)} words). When played at ${safeSpeed.toFixed(1)}x speed, it becomes a crisp ~${safeFinalDuration}s reel.
- Break the exact words of spokenText sequentially into ${Math.max(6, safeScenes - 2)} to ${safeScenes + 2} kinetic display beats in "scenes". Every spoken word should be represented without skipping chunks so audio and typography stay tightly locked!
- Also write "caption": a short, organic, high-engagement Facebook Reel caption (1-2 punchy original hook lines + gentle follow/save message + 5-6 relevant motivational hashtags). No spammy engagement bait.
- Each scene's "word" should be short (1 to 2 words max, uppercase visually punchy).
- Optionally add "topLabel" or "bottomEcho" on ~30% of scenes to create stacked editorial depth.
- Assign "tone": alternate thoughtfully between "primary", "secondary", and "white".
- Assign "fontStyle": mix "extended", "serif-flourish", "condensed-italic", and "heavy-impact".
- Assign "effect": mix "glow-pop", "streak-sweep", "stack-echo", "flash-burst", "rgb-split", and "flourish-draw". Put "flashBefore": true on 1-2 climactic drop moments.
- "weight" should be a relative timing weight between 0.6 and 1.8.

${FACEBOOK_SAFE_CONTENT_RULES}`;

  const prompt = `Create a 100% original, unique, Facebook-safe kinetic typography Reel script${params.targetPageName ? ` exclusively for the page "${params.targetPageName}"` : ''}.
Motivational Category: ${params.nicheLabel} (${params.nicheTagline})
${cleanTopic ? `Selected Topic: ${cleanTopic}` : 'Create an original, goosebump-worthy, scroll-stopping motivational hook.'}
${params.angle ? `Hook Angle: ${params.angle}` : ''}
Target final duration at ${safeSpeed.toFixed(1)}x speed: ${safeFinalDuration} seconds (~${baseSec}s spoken at 1x).
Return strictly valid JSON matching the schema.`;

  const interaction = await withRetry(() =>
    ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            spokenText: { type: 'string' },
            caption: { type: 'string' },
            scenes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  word: { type: 'string' },
                  topLabel: { type: 'string' },
                  bottomEcho: { type: 'string' },
                  tone: { type: 'string', enum: ['primary', 'secondary', 'white'] },
                  fontStyle: {
                    type: 'string',
                    enum: ['extended', 'serif-flourish', 'condensed-italic', 'heavy-impact'],
                  },
                  effect: {
                    type: 'string',
                    enum: [
                      'glow-pop',
                      'streak-sweep',
                      'stack-echo',
                      'flash-burst',
                      'rgb-split',
                      'flourish-draw',
                    ],
                  },
                  weight: { type: 'number' },
                  flashBefore: { type: 'boolean' },
                },
                required: ['word', 'tone', 'fontStyle', 'effect', 'weight'],
              },
            },
          },
          required: ['title', 'spokenText', 'caption', 'scenes'],
        },
      },
    }),
  );

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) throw new Error('Gemini returned an empty script response.');

  const parsed = JSON.parse(rawJson);
  if (!parsed.spokenText || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw new Error('Script response was missing required fields.');
  }

  return {
    title: String(parsed.title || params.nicheLabel).slice(0, 60),
    spokenText: String(parsed.spokenText).trim(),
    caption: String(parsed.caption || `${params.nicheLabel} #reels #motivation`)
      .trim()
      .slice(0, 1800),
    scenes: parsed.scenes.map((s: Record<string, unknown>) => ({
      word: String(s.word || '').trim().toUpperCase(),
      topLabel: s.topLabel ? String(s.topLabel).trim().toUpperCase() : undefined,
      bottomEcho: s.bottomEcho ? String(s.bottomEcho).trim().toUpperCase() : undefined,
      tone: s.tone === 'secondary' || s.tone === 'white' ? s.tone : 'primary',
      fontStyle:
        s.fontStyle === 'serif-flourish' ||
        s.fontStyle === 'condensed-italic' ||
        s.fontStyle === 'heavy-impact'
          ? s.fontStyle
          : 'extended',
      effect:
        s.effect === 'streak-sweep' ||
        s.effect === 'stack-echo' ||
        s.effect === 'flash-burst' ||
        s.effect === 'rgb-split' ||
        s.effect === 'flourish-draw'
          ? s.effect
          : 'glow-pop',
      weight: Math.min(2.2, Math.max(0.5, Number(s.weight) || 1)),
      flashBefore: Boolean(s.flashBefore),
    })),
  };
}

async function generateVoiceWithGemini(params: {
  text: string;
  voice: string;
  style: string;
  language: string;
}): Promise<{ wavBuffer: Buffer; audioBase64: string; mimeType: string; voiceUsed: string }> {
  const validVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
  const selectedVoice = validVoices.includes(params.voice) ? params.voice : 'Charon';
  const ttsLang = params.language === 'english' ? 'en-US' : 'hi-IN';

  const interaction = await withRetry(() =>
    audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: String(params.text).trim(),
          annotations: [
            {
              type: 'speech_metadata',
              style: String(params.style || 'Intense motivational narrator').slice(0, 200),
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: ttsLang,
            voice: selectedVoice,
          },
        ],
      },
      store: false,
    }),
  );

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Gemini TTS did not return audio data.');
  }
  return {
    wavBuffer: Buffer.from(audio.data, 'base64'),
    audioBase64: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
    voiceUsed: selectedVoice,
  };
}

/**
 * Full Autonomous Reel-Only Publishing Pipeline:
 * 1) Sync live Facebook Reels Insights across connected pages
 * 2) For EVERY enabled page (when uniquePerPage is ON, default):
 *    - Gemini AI auto-selects a DIFFERENT, original, Facebook-safe motivational topic
 *    - Generates a unique script, caption, voiceover, and freshly rendered 9:16 MP4 @ 1.3x
 *    - Publishes directly to that page so no two pages ever get duplicate content
 */
async function runAutomatedReelJob(triggerSlot?: ScheduledSlot): Promise<{
  ok: boolean;
  title?: string;
  topicUsed?: string;
  reelsCount: number;
  pageResults?: SlotPageResult[];
  error?: string;
}> {
  if (isJobLocked) {
    return { ok: false, reelsCount: 0, error: 'Another Reel upload job is already running.' };
  }

  isJobLocked = true;
  let state = loadAutomationState();
  const cfg = state.config;
  const enabledPages = state.pages.filter((p) => p.enabled);

  if (enabledPages.length === 0) {
    isJobLocked = false;
    const msg = 'No connected Facebook Pages are enabled. Connect a page token first.';
    appendLog(state, 'warning', msg);
    if (triggerSlot) {
      const slot = state.todaySlots.find((s) => s.id === triggerSlot.id);
      if (slot) {
        slot.status = 'failed';
        slot.error = msg;
      }
    }
    saveAutomationState(state);
    return { ok: false, reelsCount: 0, error: msg };
  }

  let reelsCount = 0;
  const pageResults: SlotPageResult[] = [];
  let lastTitle = '';
  let lastTopic = '';

  try {
    if (triggerSlot) {
      const slot = state.todaySlots.find((s) => s.id === triggerSlot.id);
      if (slot) slot.status = 'running';
      saveAutomationState(state);
    }

    let reels: TrackedReelInsight[] = state.trackedReels;
    if (cfg.autonomousMode) {
      runtimeStatus = 'analyzing';
      runtimeDetail = 'Syncing Facebook Reels insights...';
      reels = await syncAllPagesInsights();
      state = loadAutomationState();
    }

    const topicPool = getTopicPoolForConfig(cfg);
    const usedTopicsInBatch: string[] = [];
    const usedThemesInBatch: string[] = [];
    const usedVoicesInBatch: string[] = [];

    if (cfg.uniquePerPage) {
      // Unique, separate, Facebook-safe Reel for EVERY connected page
      for (let i = 0; i < enabledPages.length; i++) {
        const targetMeta = enabledPages[i];
        const livePage = state.pages.find((p) => p.id === targetMeta.id);
        if (!livePage || !livePage.enabled) continue;

        const pageRecentTopics = Array.isArray(livePage.recentTopics)
          ? livePage.recentTopics
          : [];
        const recentTitles = [
          ...pageRecentTopics,
          ...state.todaySlots.map((s) => s.title || ''),
          ...reels
            .filter((r) => r.pageId === livePage.id)
            .slice(0, 6)
            .map((r) => r.title),
        ].filter(Boolean);

        try {
          let chosenTopic = '';
          let chosenAngle = '';
          let chosenNiche = cfg.nicheLabel;
          let chosenStyle = cfg.styleNote;
          let chosenTheme: string = THEME_POOL[i % THEME_POOL.length];
          let chosenVoice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' =
            VOICE_POOL[i % VOICE_POOL.length];

          if (cfg.autonomousMode) {
            runtimeStatus = 'analyzing';
            runtimeDetail = `[${i + 1}/${enabledPages.length}] Picking unique topic for ${livePage.name}...`;
            const strategy = await decideNextReelStrategyWithGemini(
              cfg,
              reels,
              enabledPages.map((p) => p.name),
              recentTitles,
              {
                targetPageName: livePage.name,
                avoidTopicsInBatch: usedTopicsInBatch,
                avoidThemesInBatch: usedThemesInBatch,
                avoidVoicesInBatch: usedVoicesInBatch,
              },
            );
            state.aiStrategy = strategy;
            saveAutomationState(state);

            chosenTopic = strategy.nextTopic;
            chosenAngle = strategy.angle;
            chosenNiche = strategy.nicheLabel;
            chosenStyle = strategy.styleNote;
            chosenTheme = strategy.themeId;
            chosenVoice = strategy.voice;
          } else {
            chosenTopic = pickUniqueFallbackTopic(
              topicPool,
              [...usedTopicsInBatch, ...pageRecentTopics],
              topicCursor++,
            );
          }

          usedTopicsInBatch.push(chosenTopic);
          usedThemesInBatch.push(chosenTheme);
          usedVoicesInBatch.push(chosenVoice);

          appendLog(
            state,
            'info',
            `[${livePage.name}] AI auto-selected unique topic: "${chosenTopic}" (${chosenVoice} · ${chosenTheme})`,
            { pageName: livePage.name },
          );
          saveAutomationState(state);

          runtimeStatus = 'generating';
          runtimeDetail = `[${i + 1}/${enabledPages.length}] Writing unique script for ${livePage.name}...`;
          const script = await generateScriptWithGemini({
            nicheLabel: chosenNiche,
            nicheTagline: cfg.nicheTagline,
            topic: chosenTopic,
            angle: chosenAngle,
            targetPageName: livePage.name,
            language: cfg.language,
            targetDurationSec: cfg.targetDurationSec,
            speed: cfg.speed,
          });

          runtimeDetail = `[${i + 1}/${enabledPages.length}] Generating ${chosenVoice} voice for ${livePage.name}...`;
          const voice = await generateVoiceWithGemini({
            text: script.spokenText,
            voice: chosenVoice,
            style: chosenStyle,
            language: cfg.language,
          });

          runtimeStatus = 'rendering';
          runtimeDetail = `[${i + 1}/${enabledPages.length}] Rendering unique MP4 for ${livePage.name} @ ${cfg.speed.toFixed(1)}x...`;
          const { mp4Buffer, durationSec } = await renderReelMp4OnServer({
            wavBuffer: voice.wavBuffer,
            scenes: script.scenes,
            speed: cfg.speed,
            themeId: chosenTheme,
            includeBeat: cfg.includeBeat,
            watermarkText: cfg.watermarkText,
          });

          runtimeStatus = 'publishing';
          runtimeDetail = `[${i + 1}/${enabledPages.length}] Posting Reel to ${livePage.name}...`;
          const pageToken = decryptToken(livePage.encryptedToken);
          const reelResult = await publishReelToPage(
            livePage.id,
            pageToken,
            mp4Buffer,
            script.caption,
          );

          livePage.reelsPublished += 1;
          livePage.lastPostedAt = new Date().toISOString();
          livePage.lastError = null;
          livePage.lastTopicUsed = chosenTopic;
          livePage.recentTopics = [chosenTopic, ...pageRecentTopics].slice(0, 20);
          state.totalReelsPublished += 1;
          reelsCount += 1;
          lastTitle = script.title;
          lastTopic = chosenTopic;

          pageResults.push({
            pageId: livePage.id,
            pageName: livePage.name,
            title: script.title,
            topicUsed: chosenTopic,
            status: 'posted',
            reelId: reelResult.videoId,
            fbStatusMessage: reelResult.fbStatusMessage,
          });
          lastRunJob.reelsCount = reelsCount;
          lastRunJob.pageResults = [...pageResults];
          lastRunJob.detail = `[${i + 1}/${enabledPages.length}] Posted to ${livePage.name} (ID ${reelResult.videoId})`;

          appendLog(
            state,
            'success',
            `Reel published on ${livePage.name} (FB ID: ${reelResult.videoId}): "${script.title}" (${durationSec.toFixed(1)}s @ ${cfg.speed.toFixed(1)}x)`,
            {
              pageName: livePage.name,
              reelId: reelResult.videoId,
            },
          );
          saveAutomationState(state);
        } catch (pageErr) {
          const pm = pageErr instanceof Error ? pageErr.message : String(pageErr);
          livePage.lastError = pm;
          pageResults.push({
            pageId: livePage.id,
            pageName: livePage.name,
            title: 'Failed',
            topicUsed: usedTopicsInBatch[usedTopicsInBatch.length - 1] || '',
            status: 'failed',
            error: pm,
          });
          lastRunJob.failedCount = pageResults.filter((r) => r.status === 'failed').length;
          lastRunJob.pageResults = [...pageResults];
          lastRunJob.detail = `[${i + 1}/${enabledPages.length}] Failed on ${livePage.name}: ${pm.slice(0, 80)}`;
          appendLog(state, 'error', `Unique Reel failed on ${livePage.name}: ${pm}`, {
            pageName: livePage.name,
          });
          saveAutomationState(state);
        }

        // Brief stagger between pages for safe, natural publishing pacing
        if (i < enabledPages.length - 1) {
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
    } else {
      // Legacy shared-video mode (only if user explicitly disables uniquePerPage)
      let chosenTopic = '';
      let chosenAngle = '';
      let chosenNiche = cfg.nicheLabel;
      let chosenStyle = cfg.styleNote;
      let chosenTheme = cfg.themeId;
      let chosenVoice = cfg.voice;

      if (cfg.autonomousMode) {
        runtimeDetail = 'Gemini AI analyzing top-ranking posts...';
        const recentTitles = state.todaySlots
          .map((s) => s.title || '')
          .concat(reels.slice(0, 6).map((r) => r.title))
          .filter(Boolean);
        const strategy = await decideNextReelStrategyWithGemini(
          cfg,
          reels,
          enabledPages.map((p) => p.name),
          recentTitles,
        );
        state.aiStrategy = strategy;
        saveAutomationState(state);
        chosenTopic = strategy.nextTopic;
        chosenAngle = strategy.angle;
        chosenNiche = strategy.nicheLabel;
        chosenStyle = strategy.styleNote;
        chosenTheme = strategy.themeId;
        chosenVoice = strategy.voice;
      } else {
        chosenTopic = pickUniqueFallbackTopic(topicPool, [], topicCursor++);
      }

      runtimeStatus = 'generating';
      runtimeDetail = `Writing script: "${chosenTopic.slice(0, 32)}..."`;
      const script = await generateScriptWithGemini({
        nicheLabel: chosenNiche,
        nicheTagline: cfg.nicheTagline,
        topic: chosenTopic,
        angle: chosenAngle,
        language: cfg.language,
        targetDurationSec: cfg.targetDurationSec,
        speed: cfg.speed,
      });

      runtimeDetail = `Generating ${chosenVoice} voiceover...`;
      const voice = await generateVoiceWithGemini({
        text: script.spokenText,
        voice: chosenVoice,
        style: chosenStyle,
        language: cfg.language,
      });

      runtimeStatus = 'rendering';
      runtimeDetail = `Rendering 9:16 MP4 @ ${cfg.speed.toFixed(1)}x...`;
      const { mp4Buffer } = await renderReelMp4OnServer({
        wavBuffer: voice.wavBuffer,
        scenes: script.scenes,
        speed: cfg.speed,
        themeId: chosenTheme,
        includeBeat: cfg.includeBeat,
        watermarkText: cfg.watermarkText,
      });

      runtimeStatus = 'publishing';
      for (const page of state.pages.filter((p) => p.enabled)) {
        runtimeDetail = `Uploading Reel to ${page.name}...`;
        try {
          const pageToken = decryptToken(page.encryptedToken);
          const reelResult = await publishReelToPage(page.id, pageToken, mp4Buffer, script.caption);
          page.reelsPublished += 1;
          page.lastPostedAt = new Date().toISOString();
          page.lastError = null;
          page.lastTopicUsed = chosenTopic;
          page.recentTopics = [chosenTopic, ...(page.recentTopics || [])].slice(0, 20);
          state.totalReelsPublished += 1;
          reelsCount += 1;
          lastTitle = script.title;
          lastTopic = chosenTopic;
          pageResults.push({
            pageId: page.id,
            pageName: page.name,
            title: script.title,
            topicUsed: chosenTopic,
            status: 'posted',
            reelId: reelResult.videoId,
            fbStatusMessage: reelResult.fbStatusMessage,
          });
          lastRunJob.reelsCount = reelsCount;
          lastRunJob.pageResults = [...pageResults];
          lastRunJob.detail = `Posted to ${page.name} (ID ${reelResult.videoId})`;
          appendLog(
            state,
            'success',
            `Reel published on ${page.name} (FB ID: ${reelResult.videoId}): "${script.title}"`,
            {
              pageName: page.name,
              reelId: reelResult.videoId,
            },
          );
        } catch (pageErr) {
          const pm = pageErr instanceof Error ? pageErr.message : String(pageErr);
          page.lastError = pm;
          pageResults.push({
            pageId: page.id,
            pageName: page.name,
            title: script.title,
            topicUsed: chosenTopic,
            status: 'failed',
            error: pm,
          });
          lastRunJob.failedCount = pageResults.filter((r) => r.status === 'failed').length;
          lastRunJob.pageResults = [...pageResults];
          appendLog(state, 'error', `Upload failed on ${page.name}: ${pm}`, {
            pageName: page.name,
          });
        }
      }
    }

    state.lastRunAtIso = new Date().toISOString();
    const summaryTitle =
      cfg.uniquePerPage && reelsCount > 1
        ? `${reelsCount} unique reels posted`
        : lastTitle || 'Unique Reel Batch';
    if (triggerSlot) {
      const slot = state.todaySlots.find((s) => s.id === triggerSlot.id);
      if (slot) {
        slot.status = reelsCount > 0 ? 'completed' : 'failed';
        slot.title = summaryTitle;
        slot.topicUsed = lastTopic;
        slot.completedAtIso = new Date().toISOString();
        slot.pageResults = pageResults;
        if (reelsCount === 0) slot.error = 'All connected pages failed to upload.';
      }
    }
    saveAutomationState(state);

    runtimeStatus = 'idle';
    runtimeDetail =
      reelsCount > 0
        ? cfg.uniquePerPage
          ? `Posted ${reelsCount} unique, safe reel(s) across pages`
          : `Last Reel "${lastTitle}" posted to ${reelsCount} page(s)`
        : 'Last upload failed — check activity log';

    return {
      ok: reelsCount > 0,
      title: summaryTitle,
      topicUsed: lastTopic,
      reelsCount,
      pageResults,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    appendLog(state, 'error', `Automation error: ${msg}`);
    if (triggerSlot) {
      const slot = state.todaySlots.find((s) => s.id === triggerSlot.id);
      if (slot) {
        slot.status = 'failed';
        slot.error = msg;
      }
    }
    saveAutomationState(state);
    runtimeStatus = 'idle';
    runtimeDetail = `Error: ${msg.slice(0, 60)}`;
    return { ok: false, reelsCount, pageResults, error: msg };
  } finally {
    isJobLocked = false;
  }
}

/**
 * Checks daily rollover and triggers any pending random slot whose scheduled time has arrived.
 */
async function tickScheduler(): Promise<{ triggered: boolean; slotId?: string; result?: unknown }> {
  const state = loadAutomationState();
  const now = new Date();
  const todayKey = getDateKeyInTimezone(now, state.config.timezone);

  if (state.scheduleDateKey !== todayKey) {
    state.scheduleDateKey = todayKey;
    state.todaySlots = generateDailyRandomSlots(state.config, now);
    appendLog(
      state,
      'info',
      `Generated ${state.todaySlots.length} new random slots for ${todayKey} (${state.config.windowStartHour}:00–${state.config.windowEndHour}:00).`,
    );
    saveAutomationState(state);
  }

  if (!state.config.enabled || isJobLocked) {
    return { triggered: false };
  }

  const dueSlot = state.todaySlots.find(
    (s) => s.status === 'pending' && new Date(s.scheduledAtIso).getTime() <= now.getTime(),
  );
  if (!dueSlot) {
    return { triggered: false };
  }

  const result = await runAutomatedReelJob(dueSlot);
  return { triggered: true, slotId: dueSlot.id, result };
}

// ---------- Studio Endpoints ----------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

app.post('/api/script', async (req, res) => {
  try {
    const data = await generateScriptWithGemini({
      nicheLabel: String(req.body?.nicheLabel || 'Motivation & Mindset'),
      nicheTagline: String(req.body?.nicheTagline || 'Bold viral hooks with neon glow'),
      topic: String(req.body?.topic || ''),
      language: String(req.body?.language || 'hinglish'),
      targetDurationSec: Number(req.body?.targetDurationSec) || 15,
      speed: Number(req.body?.speed) || 1.3,
      sceneCount: req.body?.sceneCount ? Number(req.body.sceneCount) : undefined,
    });
    res.json(data);
  } catch (err) {
    const info = extractErrorMessage(err);
    console.error('[/api/script] error:', err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/voice', async (req, res) => {
  try {
    const cleanText = String(req.body?.text || '').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Voice script text is required.' });
      return;
    }
    const voice = await generateVoiceWithGemini({
      text: cleanText,
      voice: String(req.body?.voice || 'Fenrir'),
      style: String(
        req.body?.style ||
          'Deep, dramatic, expressive reel narrator with punchy rhythmic pauses',
      ),
      language: String(req.body?.language || 'hinglish'),
    });
    res.json({
      audioBase64: voice.audioBase64,
      mimeType: voice.mimeType,
      voiceUsed: voice.voiceUsed,
    });
  } catch (err) {
    const info = extractErrorMessage(err);
    console.error('[/api/voice] error:', err);
    res.status(info.status).json({ error: info.message });
  }
});

// ---------- Autonomous Facebook Growth Endpoints (Reels Only) ----------

app.get('/api/automation/state', (_req, res) => {
  const state = loadAutomationState();
  res.json(toPublicState(state, runtimeStatus, runtimeDetail));
});

app.post('/api/automation/config', (req, res) => {
  try {
    const state = loadAutomationState();
    const b = req.body ?? {};
    const prevStart = state.config.windowStartHour;
    const prevEnd = state.config.windowEndHour;
    const prevCount = state.config.postsPerDay;
    const prevTz = state.config.timezone;

    const nextConfig: AutomationConfig = {
      ...state.config,
      enabled: typeof b.enabled === 'boolean' ? b.enabled : state.config.enabled,
      autonomousMode:
        typeof b.autonomousMode === 'boolean' ? b.autonomousMode : state.config.autonomousMode,
      uniquePerPage:
        typeof b.uniquePerPage === 'boolean' ? b.uniquePerPage : state.config.uniquePerPage,
      topicMode:
        b.topicMode === 'pool' || b.topicMode === 'auto'
          ? b.topicMode
          : state.config.topicMode,
      nicheId: typeof b.nicheId === 'string' ? b.nicheId.slice(0, 48) : state.config.nicheId,
      nicheLabel:
        typeof b.nicheLabel === 'string' ? b.nicheLabel.slice(0, 80) : state.config.nicheLabel,
      nicheTagline:
        typeof b.nicheTagline === 'string'
          ? b.nicheTagline.slice(0, 180)
          : state.config.nicheTagline,
      styleNote:
        typeof b.styleNote === 'string' ? b.styleNote.slice(0, 240) : state.config.styleNote,
      language:
        b.language === 'hindi' || b.language === 'english' || b.language === 'hinglish'
          ? b.language
          : state.config.language,
      voice: ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'].includes(b.voice)
        ? b.voice
        : state.config.voice,
      speed: Math.min(2.0, Math.max(0.8, Number(b.speed) || state.config.speed)),
      targetDurationSec: Math.min(
        30,
        Math.max(8, Number(b.targetDurationSec) || state.config.targetDurationSec),
      ),
      themeId: typeof b.themeId === 'string' ? b.themeId.slice(0, 60) : state.config.themeId,
      postsPerDay: Math.min(6, Math.max(1, Number(b.postsPerDay) || state.config.postsPerDay)),
      windowStartHour: Math.min(
        20,
        Math.max(
          0,
          b.windowStartHour !== undefined ? Number(b.windowStartHour) : state.config.windowStartHour,
        ),
      ),
      windowEndHour: Math.min(
        24,
        Math.max(
          1,
          b.windowEndHour !== undefined ? Number(b.windowEndHour) : state.config.windowEndHour,
        ),
      ),
      timezone:
        typeof b.timezone === 'string' && b.timezone.trim()
          ? b.timezone.trim().slice(0, 64)
          : state.config.timezone,
      includeBeat:
        typeof b.includeBeat === 'boolean' ? b.includeBeat : state.config.includeBeat,
      watermarkText:
        typeof b.watermarkText === 'string'
          ? b.watermarkText.slice(0, 40)
          : state.config.watermarkText,
      autoTopics: Array.isArray(b.autoTopics)
        ? Array.from(
            new Set<string>(
              b.autoTopics
                .map((t: unknown) => String(t || '').trim().slice(0, 180))
                .filter((t: string): t is string => t.length > 0),
            ),
          ).slice(0, 80)
        : state.config.autoTopics,
    };

    if (nextConfig.windowEndHour <= nextConfig.windowStartHour) {
      nextConfig.windowEndHour = Math.min(24, nextConfig.windowStartHour + 2);
    }

    const scheduleChanged =
      prevStart !== nextConfig.windowStartHour ||
      prevEnd !== nextConfig.windowEndHour ||
      prevCount !== nextConfig.postsPerDay ||
      prevTz !== nextConfig.timezone;

    state.config = nextConfig;
    if (scheduleChanged) {
      const now = new Date();
      state.scheduleDateKey = getDateKeyInTimezone(now, nextConfig.timezone);
      state.todaySlots = generateDailyRandomSlots(nextConfig, now);
      appendLog(
        state,
        'info',
        `Updated daily Reel schedule: ${nextConfig.postsPerDay} reels between ${nextConfig.windowStartHour}:00 and ${nextConfig.windowEndHour}:00 (${nextConfig.timezone}).`,
      );
    }
    if (b.enabled === true && state.pages.some((p) => p.enabled)) {
      appendLog(state, 'info', '24/7 autonomous Facebook Reels growth enabled.');
    } else if (b.enabled === false) {
      appendLog(state, 'info', '24/7 Facebook auto-posting paused.');
    }

    saveAutomationState(state);
    res.json(toPublicState(state, runtimeStatus, runtimeDetail));
  } catch (err) {
    const info = extractErrorMessage(err);
    res.status(info.status).json({ error: info.message });
  }
});

app.post('/api/automation/connect-token', async (req, res) => {
  try {
    const accessToken = String(req.body?.accessToken || '').trim();
    const pages = await fetchPagesFromAccessToken(accessToken);

    const state = loadAutomationState();
    let added = 0;
    let updated = 0;

    for (const p of pages) {
      const existing = state.pages.find((row) => row.id === p.id);
      if (existing) {
        existing.name = p.name;
        existing.category = p.category;
        existing.followersCount = p.followersCount;
        existing.encryptedToken = encryptToken(p.accessToken);
        existing.tokenPreview = maskToken(p.accessToken);
        existing.lastError = null;
        updated += 1;
      } else {
        state.pages.push({
          id: p.id,
          name: p.name,
          category: p.category,
          followersCount: p.followersCount,
          encryptedToken: encryptToken(p.accessToken),
          tokenPreview: maskToken(p.accessToken),
          enabled: true,
          connectedAt: new Date().toISOString(),
          lastPostedAt: null,
          lastError: null,
          reelsPublished: 0,
        });
        added += 1;
      }
    }

    appendLog(
      state,
      'success',
      `Connected ${pages.length} Facebook page(s) (${added} new, ${updated} updated) via Graph API.`,
    );
    saveAutomationState(state);
    res.json(toPublicState(state, runtimeStatus, runtimeDetail));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg });
  }
});

app.post('/api/automation/connect-page', async (req, res) => {
  try {
    const pageId = String(req.body?.pageId || '').trim();
    const pageAccessToken = String(req.body?.pageAccessToken || '').trim();
    const p = await verifySinglePageToken(pageId, pageAccessToken);

    const state = loadAutomationState();
    const existing = state.pages.find((row) => row.id === p.id);
    if (existing) {
      existing.name = p.name;
      existing.category = p.category;
      existing.followersCount = p.followersCount;
      existing.encryptedToken = encryptToken(p.accessToken);
      existing.tokenPreview = maskToken(p.accessToken);
      existing.enabled = true;
      existing.lastError = null;
    } else {
      state.pages.push({
        id: p.id,
        name: p.name,
        category: p.category,
        followersCount: p.followersCount,
        encryptedToken: encryptToken(p.accessToken),
        tokenPreview: maskToken(p.accessToken),
        enabled: true,
        connectedAt: new Date().toISOString(),
        lastPostedAt: null,
        lastError: null,
        reelsPublished: 0,
      });
    }

    appendLog(state, 'success', `Connected page "${p.name}" (${p.id}).`, {
      pageName: p.name,
    });
    saveAutomationState(state);
    res.json(toPublicState(state, runtimeStatus, runtimeDetail));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg });
  }
});

app.patch('/api/automation/pages/:pageId', (req, res) => {
  const pageId = String(req.params.pageId || '').trim();
  const state = loadAutomationState();
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) {
    res.status(404).json({ error: 'Connected page not found.' });
    return;
  }
  if (typeof req.body?.enabled === 'boolean') {
    page.enabled = req.body.enabled;
  }
  saveAutomationState(state);
  res.json(toPublicState(state, runtimeStatus, runtimeDetail));
});

app.delete('/api/automation/pages/:pageId', (req, res) => {
  const pageId = String(req.params.pageId || '').trim();
  const state = loadAutomationState();
  const target = state.pages.find((p) => p.id === pageId);
  state.pages = state.pages.filter((p) => p.id !== pageId);
  if (target) {
    appendLog(state, 'info', `Disconnected page "${target.name}".`, {
      pageName: target.name,
    });
  }
  saveAutomationState(state);
  res.json(toPublicState(state, runtimeStatus, runtimeDetail));
});

app.post('/api/automation/regenerate-schedule', (_req, res) => {
  const state = loadAutomationState();
  const now = new Date();
  state.scheduleDateKey = getDateKeyInTimezone(now, state.config.timezone);
  state.todaySlots = generateDailyRandomSlots(state.config, now);
  appendLog(
    state,
    'info',
    `Regenerated ${state.todaySlots.length} fresh random Reel slots for today.`,
  );
  saveAutomationState(state);
  res.json(toPublicState(state, runtimeStatus, runtimeDetail));
});

// Check live Facebook token permissions & token type (USER vs PAGE) for all connected pages
app.post('/api/automation/check-permissions', async (_req, res) => {
  const state = loadAutomationState();
  const diagnostics = [];
  for (const p of state.pages) {
    try {
      const tok = decryptToken(p.encryptedToken);
      const diag = await diagnosePageToken(p.id, tok, p.name);
      diagnostics.push(diag);
      if (!diag.canPostReels) {
        p.lastError = diag.hint;
      } else {
        p.lastError = null;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagnostics.push({
        pageId: p.id,
        pageName: p.name,
        tokenType: 'UNKNOWN',
        isValid: false,
        expiresAt: 0,
        scopes: [],
        missingScopes: ['pages_manage_posts'],
        canPostReels: false,
        hint: `Could not read stored token (${msg}). Reconnect this page with a fresh token.`,
      });
    }
  }
  saveAutomationState(state);
  res.json({
    diagnostics,
    state: toPublicState(state, runtimeStatus, runtimeDetail),
  });
});

// Sync live Facebook Reels insights across all connected pages
app.post('/api/automation/sync-insights', async (_req, res) => {
  try {
    await syncAllPagesInsights();
    const state = loadAutomationState();
    res.json(toPublicState(state, runtimeStatus, runtimeDetail));
  } catch (err) {
    const info = extractErrorMessage(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Ask Gemini Growth Brain to inspect insights and decide next winning Reel strategy
app.post('/api/automation/ai-strategy', async (_req, res) => {
  try {
    const reels = await syncAllPagesInsights();
    const state = loadAutomationState();
    const enabledPages = state.pages.filter((p) => p.enabled);
    const recentTitles = state.todaySlots
      .map((s) => s.title || '')
      .concat(reels.slice(0, 6).map((r) => r.title))
      .filter(Boolean);

    const strategy = await decideNextReelStrategyWithGemini(
      state.config,
      reels,
      enabledPages.map((p) => p.name),
      recentTitles,
    );
    state.aiStrategy = strategy;
    appendLog(
      state,
      'info',
      `Gemini AI updated growth plan -> "${strategy.nextTopic}"`,
    );
    saveAutomationState(state);
    res.json(toPublicState(state, runtimeStatus, runtimeDetail));
  } catch (err) {
    const info = extractErrorMessage(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Check live status & real Facebook API result of the latest Post Now run
app.get('/api/automation/run-status', (_req, res) => {
  const state = loadAutomationState();
  res.json({
    ok: true,
    isRunning: isJobLocked,
    job: {
      ...lastRunJob,
      detail: isJobLocked ? runtimeDetail : lastRunJob.detail,
    },
    state: toPublicState(state, runtimeStatus, runtimeDetail),
  });
});

// Trigger autonomous Reel generation + publish to ALL enabled pages.
// Immediately returns HTTP 202 JSON (avoiding proxy timeouts / empty JSON bodies)
// while UI polls /api/automation/run-status for live progress & real Facebook API results.
app.post('/api/automation/run-now', async (_req, res) => {
  try {
    const state = loadAutomationState();
    const enabledPages = state.pages.filter((p) => p.enabled);

    if (enabledPages.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'No connected Facebook Pages are enabled. Connect a page token first.',
        state: toPublicState(state, runtimeStatus, runtimeDetail),
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        state: toPublicState(state, runtimeStatus, runtimeDetail),
      });
      return;
    }

    // Verify stored tokens can be decrypted before launching background job
    const unreadablePages: string[] = [];
    for (const p of enabledPages) {
      try {
        const tok = decryptToken(p.encryptedToken);
        if (!tok || tok.length < 20) unreadablePages.push(p.name);
      } catch {
        unreadablePages.push(p.name);
      }
    }
    if (unreadablePages.length === enabledPages.length) {
      res.status(400).json({
        ok: false,
        error: `Stored Facebook token(s) could not be decrypted for: ${unreadablePages.join(', ')}. Reconnect via "Fetch All Pages".`,
        state: toPublicState(state, runtimeStatus, runtimeDetail),
      });
      return;
    }

    if (isJobLocked) {
      res.status(409).json({
        ok: false,
        alreadyRunning: true,
        error: 'A Reel publishing job is already running. Please wait for it to finish.',
        job: {
          ...lastRunJob,
          detail: runtimeDetail,
        },
        state: toPublicState(state, runtimeStatus, runtimeDetail),
      });
      return;
    }

    const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    lastRunJob = {
      jobId,
      status: 'running',
      startedAtIso: new Date().toISOString(),
      completedAtIso: null,
      detail: `Starting Reel publishing for ${enabledPages.length} page(s)...`,
      reelsCount: 0,
      failedCount: 0,
      error: null,
      pageResults: [],
    };
    runtimeStatus = 'analyzing';
    runtimeDetail = lastRunJob.detail;

    // Fire-and-forget safely; status & real Facebook API errors/videoIds are tracked in lastRunJob
    runAutomatedReelJob()
      .then((result) => {
        const results = result.pageResults || [];
        const failedCount = results.filter((r) => r.status === 'failed').length;
        const postedCount = results.filter((r) => r.status === 'posted').length;
        lastRunJob = {
          ...lastRunJob,
          jobId,
          status:
            postedCount > 0 && failedCount === 0
              ? 'completed'
              : postedCount > 0 && failedCount > 0
                ? 'partial'
                : 'failed',
          completedAtIso: new Date().toISOString(),
          detail:
            postedCount > 0 && failedCount === 0
              ? `Published ${postedCount} Reel(s) on Facebook`
              : postedCount > 0
                ? `Published ${postedCount}, failed ${failedCount} page(s)`
                : result.error || 'Facebook publishing failed on all enabled pages.',
          reelsCount: postedCount,
          failedCount,
          error: result.ok ? null : result.error || 'One or more pages failed to publish.',
          pageResults: results,
        };
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        lastRunJob = {
          ...lastRunJob,
          jobId,
          status: 'failed',
          completedAtIso: new Date().toISOString(),
          detail: `Failed: ${msg.slice(0, 120)}`,
          error: msg,
        };
        runtimeStatus = 'idle';
        runtimeDetail = `Error: ${msg.slice(0, 80)}`;
      });

    res.status(202).json({
      ok: true,
      accepted: true,
      jobId,
      message: `Publishing job started for ${enabledPages.length} page(s). Checking real Facebook API results...`,
      job: lastRunJob,
      state: toPublicState(state, runtimeStatus, runtimeDetail),
    });
  } catch (err) {
    const info = extractErrorMessage(err);
    res.status(info.status).json({ ok: false, error: info.message });
  }
});

// Render a real server-side FFmpeg MP4 preview using automation settings (no upload)
app.post('/api/automation/preview-mp4', async (_req, res) => {
  try {
    const state = loadAutomationState();
    const cfg = state.config;
    const topic = state.aiStrategy?.nextTopic || cfg.autoTopics[0] || 'Khamoshi se mehnat karo aur result se jawab do';

    const script = await generateScriptWithGemini({
      nicheLabel: state.aiStrategy?.nicheLabel || cfg.nicheLabel,
      nicheTagline: cfg.nicheTagline,
      topic,
      angle: state.aiStrategy?.angle,
      language: cfg.language,
      targetDurationSec: cfg.targetDurationSec,
      speed: cfg.speed,
    });
    const voice = await generateVoiceWithGemini({
      text: script.spokenText,
      voice: state.aiStrategy?.voice || cfg.voice,
      style: state.aiStrategy?.styleNote || cfg.styleNote,
      language: cfg.language,
    });
    const { mp4Buffer } = await renderReelMp4OnServer({
      wavBuffer: voice.wavBuffer,
      scenes: script.scenes,
      speed: cfg.speed,
      themeId: state.aiStrategy?.themeId || cfg.themeId,
      includeBeat: cfg.includeBeat,
      watermarkText: cfg.watermarkText,
    });

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="auto-reel-${cfg.speed.toFixed(1)}x.mp4"`,
    );
    res.send(mp4Buffer);
  } catch (err) {
    const info = extractErrorMessage(err);
    console.error('[/api/automation/preview-mp4] error:', err);
    res.status(info.status).json({ error: info.message });
  }
});

app.delete('/api/automation/logs', (_req, res) => {
  const state = loadAutomationState();
  state.logs = [];
  saveAutomationState(state);
  res.json(toPublicState(state, runtimeStatus, runtimeDetail));
});

// External 24/7 cron pinger endpoint (protected by optional CRON_SECRET env var)
app.post('/api/automation/tick', async (req, res) => {
  const configuredSecret = process.env.CRON_SECRET?.trim();
  if (configuredSecret) {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader !== `Bearer ${configuredSecret}`) {
      res.status(401).json({ error: 'Unauthorized cron trigger.' });
      return;
    }
  }
  const outcome = await tickScheduler();
  const state = loadAutomationState();
  res.json({
    outcome,
    state: toPublicState(state, runtimeStatus, runtimeDetail),
  });
});

async function syncPagesFromEnvToken(): Promise<void> {
  const envToken = process.env.FB_ACCESS_TOKEN?.trim();
  if (!envToken || envToken === 'OPTIONAL_FB_SYSTEM_USER_TOKEN') {
    return;
  }

  try {
    const pages = await fetchPagesFromAccessToken(envToken);
    if (pages.length === 0) {
      return;
    }

    const state = loadAutomationState();
    const wasFreshState = state.pages.length === 0;
    let added = 0;
    let updated = 0;

    for (const p of pages) {
      const existing = state.pages.find((row) => row.id === p.id);
      if (existing) {
        existing.name = p.name;
        existing.category = p.category;
        existing.followersCount = p.followersCount;
        existing.encryptedToken = encryptToken(p.accessToken);
        existing.tokenPreview = maskToken(p.accessToken);
        existing.lastError = null;
        updated += 1;
      } else {
        state.pages.push({
          id: p.id,
          name: p.name,
          category: p.category,
          followersCount: p.followersCount,
          encryptedToken: encryptToken(p.accessToken),
          tokenPreview: maskToken(p.accessToken),
          enabled: true,
          connectedAt: new Date().toISOString(),
          lastPostedAt: null,
          lastError: null,
          reelsPublished: 0,
        });
        added += 1;
      }
    }

    // Resume 24/7 autonomous posting automatically if container started from empty state
    if (wasFreshState && added > 0) {
      state.config.enabled = true;
      state.config.autonomousMode = true;
      appendLog(
        state,
        'success',
        `Auto-restored ${pages.length} Facebook page(s) from environment secret and enabled 24/7 autonomous Reel growth.`,
      );
    } else if (added > 0) {
      appendLog(
        state,
        'success',
        `Synced ${pages.length} Facebook page(s) (${added} new, ${updated} refreshed) from environment secret.`,
      );
    }

    saveAutomationState(state);
    console.log(`[startup] Synced ${pages.length} Facebook page(s) (${added} new, ${updated} refreshed).`);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = envToken ? rawMsg.split(envToken).join('[REDACTED]') : rawMsg;
    console.warn(`[startup] FB_ACCESS_TOKEN auto-sync skipped: ${safeMsg}`);
    try {
      const state = loadAutomationState();
      appendLog(state, 'warning', `Startup secret sync skipped: ${safeMsg.slice(0, 180)}`);
      saveAutomationState(state);
    } catch {
      // Non-fatal
    }
  }
}

async function start() {
  // Always return valid JSON for unknown /api/* routes (never fall through to HTML)
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      ok: false,
      error: `API endpoint not found: ${req.method} ${req.path}`,
    });
  });

  // Global JSON error handler for malformed JSON bodies or unexpected Express errors
  app.use(
    (
      err: Error & { status?: number; type?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (req.path.startsWith('/api')) {
        const status =
          err.type === 'entity.parse.failed'
            ? 400
            : typeof err.status === 'number' && err.status >= 400 && err.status < 600
              ? err.status
              : 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.status(status).json({
          ok: false,
          error:
            err.type === 'entity.parse.failed'
              ? 'Invalid JSON in request body.'
              : err.message || 'Unexpected server error.',
        });
        return;
      }
      next(err);
    },
  );

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Non-fatal auto-restore of connected pages from FB_ACCESS_TOKEN secret (if configured)
  await syncPagesFromEnvToken();

  // Start background 24/7 scheduler checker (ticks every 30 seconds)
  setInterval(() => {
    tickScheduler().catch((err) => {
      console.error('[scheduler] tick error:', err);
    });
  }, 30_000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kinetic Reel Growth AI running on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
