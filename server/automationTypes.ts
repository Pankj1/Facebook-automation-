export type AutomationMode =
  | 'idle'
  | 'analyzing'
  | 'generating'
  | 'rendering'
  | 'publishing';

export interface StoredFacebookPage {
  id: string;
  name: string;
  category: string;
  followersCount: number;
  encryptedToken: string;
  tokenPreview: string;
  enabled: boolean;
  connectedAt: string;
  lastPostedAt: string | null;
  lastError: string | null;
  reelsPublished: number;
  storiesPublished?: number;
  lastTopicUsed?: string | null;
  recentTopics?: string[];
}

export interface PublicFacebookPage {
  id: string;
  name: string;
  category: string;
  followersCount: number;
  tokenPreview: string;
  enabled: boolean;
  connectedAt: string;
  lastPostedAt: string | null;
  lastError: string | null;
  reelsPublished: number;
  lastTopicUsed?: string | null;
}

export interface TrackedReelInsight {
  videoId: string;
  pageId: string;
  pageName: string;
  title: string;
  description: string;
  createdTime: string;
  permalinkUrl: string | null;
  plays: number;
  reach: number;
  likes: number;
  comments: number;
  rankScore: number;
}

export interface AiGrowthStrategy {
  winningPattern: string;
  nextTopic: string;
  angle: string;
  reasoning: string;
  nicheLabel: string;
  styleNote: string;
  themeId: string;
  voice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  avoidTopics: string[];
  decidedAtIso: string;
}

export interface SlotPageResult {
  pageId: string;
  pageName: string;
  title: string;
  topicUsed: string;
  status: 'posted' | 'failed';
  reelId?: string;
  fbStatusMessage?: string;
  error?: string;
}

export interface RunJobStatus {
  jobId: string;
  status: 'idle' | 'running' | 'completed' | 'failed' | 'partial';
  startedAtIso: string | null;
  completedAtIso: string | null;
  detail: string;
  reelsCount: number;
  failedCount: number;
  error: string | null;
  pageResults: SlotPageResult[];
}

export interface ScheduledSlot {
  id: string;
  scheduledAtIso: string;
  displayTime: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  title?: string;
  topicUsed?: string;
  error?: string;
  completedAtIso?: string;
  pageResults?: SlotPageResult[];
}

export interface AutomationLogEntry {
  id: string;
  timestampIso: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  pageName?: string;
  reelId?: string;
}

export interface AutomationConfig {
  enabled: boolean;
  autonomousMode: boolean; // True = Gemini AI controls topic, hook, voice, & theme from insights
  uniquePerPage: boolean; // True = Generate a completely separate safe Reel for every connected page
  topicMode: 'auto' | 'pool'; // 'auto' = AI auto-selects across all motivational categories
  nicheId: string;
  nicheLabel: string;
  nicheTagline: string;
  styleNote: string;
  language: 'hinglish' | 'hindi' | 'english';
  voice: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
  speed: number;
  targetDurationSec: number;
  themeId: string;
  postsPerDay: number;
  windowStartHour: number; // Default 8 (8:00 AM)
  windowEndHour: number; // Default 22 (10:00 PM)
  timezone: string; // Default Asia/Kolkata
  includeBeat: boolean;
  watermarkText: string;
  autoTopics: string[];
}

export interface AutomationState {
  config: AutomationConfig;
  pages: StoredFacebookPage[];
  scheduleDateKey: string;
  todaySlots: ScheduledSlot[];
  logs: AutomationLogEntry[];
  trackedReels: TrackedReelInsight[];
  aiStrategy: AiGrowthStrategy | null;
  lastInsightsSyncIso: string | null;
  totalReelsPublished: number;
  lastRunAtIso: string | null;
}

export interface PublicAutomationState {
  config: AutomationConfig;
  pages: PublicFacebookPage[];
  scheduleDateKey: string;
  todaySlots: ScheduledSlot[];
  logs: AutomationLogEntry[];
  trackedReels: TrackedReelInsight[];
  aiStrategy: AiGrowthStrategy | null;
  lastInsightsSyncIso: string | null;
  totalReelsPublished: number;
  lastRunAtIso: string | null;
  runtimeStatus: AutomationMode;
  runtimeDetail: string;
  cronProtected: boolean;
}
