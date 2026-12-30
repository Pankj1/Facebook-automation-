export type ColorTone = 'primary' | 'secondary' | 'white';

export type FontStyle =
  | 'extended'
  | 'serif-flourish'
  | 'condensed-italic'
  | 'heavy-impact';

export type VisualEffect =
  | 'glow-pop'
  | 'streak-sweep'
  | 'stack-echo'
  | 'flash-burst'
  | 'rgb-split'
  | 'flourish-draw';

export type VoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export type ScriptLanguage = 'hinglish' | 'hindi' | 'english';

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  bgBase: string;
  bgGlowPrimary: string;
  bgGlowSecondary: string;
  primaryColor: string;
  primaryGlow: string;
  secondaryColor: string;
  secondaryGlow: string;
  flashTint: string;
  particleColor: string;
}

export interface NichePreset {
  id: string;
  label: string;
  tagline: string;
  defaultTopic: string;
  defaultVoice: VoiceName;
  defaultThemeId: string;
  defaultStyleNote: string;
  defaultHandle: string;
  sampleLines: string[];
  pacingEnergy: 'smooth' | 'punchy' | 'intense';
}

export interface RawScriptScene {
  word: string;
  topLabel?: string;
  bottomEcho?: string;
  tone: ColorTone;
  fontStyle: FontStyle;
  effect: VisualEffect;
  weight: number;
  flashBefore?: boolean;
}

export interface GeneratedScript {
  title: string;
  nicheId: string;
  language: ScriptLanguage;
  spokenText: string;
  scenes: RawScriptScene[];
}

export interface TimelineScene extends RawScriptScene {
  id: string;
  startSec: number; // In 1x base voice time (rendered divided by speed)
  endSec: number;
  durationSec: number;
  rotationDeg: number;
  offsetY: number;
  flourishDir: 'left' | 'right' | 'both' | 'none';
  stackLayers: string[];
  energyPeak: number;
}

export type AgentId =
  | 'script-writer'
  | 'voice-artist'
  | 'beat-director'
  | 'type-designer'
  | 'vfx-compositor'
  | 'master-editor';

export type AgentStatus = 'idle' | 'working' | 'done' | 'error';

export interface AgentSkillState {
  id: AgentId;
  order: number;
  name: string;
  role: string;
  engine: 'Gemini API' | 'Local Engine';
  skillSummary: string;
  status: AgentStatus;
  detail: string;
}

export type CinematicBgStyle =
  | 'smoke-beams'
  | 'bokeh-depth'
  | 'anamorphic-haze'
  | 'horizon-pulse';

export interface StudioProjectSettings {
  nicheId: string;
  customTopic: string;
  language: ScriptLanguage;
  voice: VoiceName;
  speed: number; // Default 1.3
  targetDurationSec: number; // Final output duration in seconds (at selected speed)
  themeId: string;
  bgStyle: CinematicBgStyle;
  handle: string;
  includeBeat: boolean;
  beatVolume: number;
  voiceVolume: number;
  showOutroHandle: boolean;
  exportResolution: '720p' | '1080p';
}
