import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AutomationConfig,
  AutomationLogEntry,
  AutomationMode,
  AutomationState,
  PublicAutomationState,
  PublicFacebookPage,
  ScheduledSlot,
  StoredFacebookPage,
} from './automationTypes.ts';
import { ALL_MOTIVATIONAL_TOPICS } from './motivationalTopics.ts';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.join(DATA_DIR, 'automation-state.json');
const KEY_FILE = path.join(DATA_DIR, '.enc-key');

export const DEFAULT_AUTOMATION_CONFIG: AutomationConfig = {
  enabled: false,
  autonomousMode: true,
  uniquePerPage: true,
  topicMode: 'auto',
  nicheId: 'motivation-hustle',
  nicheLabel: 'Motivation & Mindset',
  nicheTagline: 'All motivational categories — original, uplifting, Facebook-safe kinetic reels',
  styleNote:
    'Commanding, intense, deeply inspiring motivational narrator with sharp conviction and emotional weight',
  language: 'hinglish',
  voice: 'Fenrir',
  speed: 1.3,
  targetDurationSec: 15,
  themeId: 'reference-crimson-cyan',
  postsPerDay: 3,
  windowStartHour: 8,
  windowEndHour: 22,
  timezone: 'Asia/Kolkata',
  includeBeat: true,
  watermarkText: '',
  autoTopics: [...ALL_MOTIVATIONAL_TOPICS],
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function getEncryptionKey(): Buffer {
  const envKey = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  ensureDataDir();
  if (fs.existsSync(KEY_FILE)) {
    const raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  return generated;
}

export function encryptToken(plainToken: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainToken, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptToken(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Stored token format is invalid. Please reconnect this page.');
  }
  const key = getEncryptionKey();
  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const data = Buffer.from(parts[2], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function maskToken(token: string): string {
  const clean = token.trim();
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

export function getDateKeyInTimezone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function getTimeMinutesInTimezone(date: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return h * 60 + m;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

export function formatClockInTimezone(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
      .format(date)
      .toUpperCase();
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

export function generateDailyRandomSlots(
  config: AutomationConfig,
  now = new Date(),
): ScheduledSlot[] {
  const count = Math.max(1, Math.min(6, Number(config.postsPerDay) || 3));
  const startMin = Math.max(0, Math.min(22, Number(config.windowStartHour) || 8)) * 60;
  const endMin = Math.max(
    startMin + 60,
    Math.min(24 * 60, (Number(config.windowEndHour) || 22) * 60),
  );
  const totalWindow = endMin - startMin;

  const segmentSize = totalWindow / count;
  const nowMinutes = getTimeMinutesInTimezone(now, config.timezone);

  const slots: ScheduledSlot[] = [];
  for (let i = 0; i < count; i++) {
    const segStart = startMin + i * segmentSize;
    const pad = Math.min(22, segmentSize * 0.14);
    const minM = segStart + pad;
    const maxM = segStart + segmentSize - pad;
    const pickedMin = Math.floor(minM + Math.random() * Math.max(1, maxM - minM));

    const deltaMin = pickedMin - nowMinutes;
    const targetDate = new Date(now.getTime() + deltaMin * 60 * 1000);
    targetDate.setSeconds(0, 0);

    const status: ScheduledSlot['status'] = pickedMin < nowMinutes - 10 ? 'skipped' : 'pending';

    slots.push({
      id: `slot-${i + 1}-${Date.now().toString(36)}`,
      scheduledAtIso: targetDate.toISOString(),
      displayTime: formatClockInTimezone(targetDate, config.timezone),
      status,
    });
  }

  return slots.sort(
    (a, b) => new Date(a.scheduledAtIso).getTime() - new Date(b.scheduledAtIso).getTime(),
  );
}

export function createEmptyState(): AutomationState {
  const now = new Date();
  const config = { ...DEFAULT_AUTOMATION_CONFIG };
  return {
    config,
    pages: [],
    scheduleDateKey: getDateKeyInTimezone(now, config.timezone),
    todaySlots: generateDailyRandomSlots(config, now),
    logs: [
      {
        id: `log-init-${Date.now()}`,
        timestampIso: now.toISOString(),
        type: 'info',
        message: 'Gemini Reels Growth AI ready. Connect your Facebook pages to start growing automatically.',
      },
    ],
    trackedReels: [],
    aiStrategy: null,
    lastInsightsSyncIso: null,
    totalReelsPublished: 0,
    lastRunAtIso: null,
  };
}

export function loadAutomationState(): AutomationState {
  ensureDataDir();
  if (!fs.existsSync(STATE_FILE)) {
    const fresh = createEmptyState();
    saveAutomationState(fresh);
    return fresh;
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AutomationState> & {
      config?: Partial<AutomationConfig> & { shareToStory?: boolean };
    };
    const { shareToStory: _unused, ...restConfig } = parsed.config || {};
    void _unused;
    const cleanOldConfig = restConfig as Partial<AutomationConfig>;

    const rawTopics = Array.isArray(cleanOldConfig.autoTopics)
      ? cleanOldConfig.autoTopics
      : [];
    // Upgrade legacy 8-topic starter lists seamlessly while keeping any user-added topics
    const mergedTopics =
      rawTopics.length < 16
        ? Array.from(new Set([...rawTopics, ...ALL_MOTIVATIONAL_TOPICS])).slice(0, 80)
        : rawTopics;

    const mergedConfig: AutomationConfig = {
      ...DEFAULT_AUTOMATION_CONFIG,
      ...cleanOldConfig,
      autonomousMode:
        typeof cleanOldConfig.autonomousMode === 'boolean'
          ? cleanOldConfig.autonomousMode
          : true,
      uniquePerPage:
        typeof cleanOldConfig.uniquePerPage === 'boolean'
          ? cleanOldConfig.uniquePerPage
          : true,
      topicMode:
        cleanOldConfig.topicMode === 'pool' || cleanOldConfig.topicMode === 'auto'
          ? cleanOldConfig.topicMode
          : 'auto',
      autoTopics: mergedTopics,
    };

    const state: AutomationState = {
      config: mergedConfig,
      pages: Array.isArray(parsed.pages) ? parsed.pages : [],
      scheduleDateKey:
        parsed.scheduleDateKey || getDateKeyInTimezone(new Date(), mergedConfig.timezone),
      todaySlots: Array.isArray(parsed.todaySlots) ? parsed.todaySlots : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 120) : [],
      trackedReels: Array.isArray(parsed.trackedReels) ? parsed.trackedReels : [],
      aiStrategy: parsed.aiStrategy || null,
      lastInsightsSyncIso: parsed.lastInsightsSyncIso || null,
      totalReelsPublished: Number(parsed.totalReelsPublished) || 0,
      lastRunAtIso: parsed.lastRunAtIso || null,
    };

    const todayKey = getDateKeyInTimezone(new Date(), mergedConfig.timezone);
    if (state.scheduleDateKey !== todayKey || state.todaySlots.length === 0) {
      state.scheduleDateKey = todayKey;
      state.todaySlots = generateDailyRandomSlots(mergedConfig, new Date());
      saveAutomationState(state);
    }
    return state;
  } catch {
    const fresh = createEmptyState();
    saveAutomationState(fresh);
    return fresh;
  }
}

export function saveAutomationState(state: AutomationState): void {
  ensureDataDir();
  state.logs = state.logs.slice(0, 120);
  state.trackedReels = state.trackedReels.slice(0, 80);
  const tmpFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, STATE_FILE);
}

export function appendLog(
  state: AutomationState,
  type: AutomationLogEntry['type'],
  message: string,
  extra?: Pick<AutomationLogEntry, 'pageName' | 'reelId'>,
) {
  state.logs.unshift({
    id: `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestampIso: new Date().toISOString(),
    type,
    message,
    ...extra,
  });
  state.logs = state.logs.slice(0, 120);
}

export function toPublicPage(p: StoredFacebookPage): PublicFacebookPage {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    followersCount: p.followersCount,
    tokenPreview: p.tokenPreview,
    enabled: p.enabled,
    connectedAt: p.connectedAt,
    lastPostedAt: p.lastPostedAt,
    lastError: p.lastError,
    reelsPublished: p.reelsPublished,
    lastTopicUsed: p.lastTopicUsed || null,
  };
}

export function toPublicState(
  state: AutomationState,
  runtimeStatus: AutomationMode,
  runtimeDetail: string,
): PublicAutomationState {
  return {
    config: state.config,
    pages: state.pages.map(toPublicPage),
    scheduleDateKey: state.scheduleDateKey,
    todaySlots: state.todaySlots,
    logs: state.logs.slice(0, 60),
    trackedReels: state.trackedReels
      .slice()
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 24),
    aiStrategy: state.aiStrategy,
    lastInsightsSyncIso: state.lastInsightsSyncIso,
    totalReelsPublished: state.totalReelsPublished,
    lastRunAtIso: state.lastRunAtIso,
    runtimeStatus,
    runtimeDetail,
    cronProtected: Boolean(process.env.CRON_SECRET?.trim()),
  };
}
