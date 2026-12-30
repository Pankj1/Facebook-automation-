import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  AlertCircle,
  Film,
  Loader2,
  Music2,
  Play,
  Send,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AgentId,
  AgentSkillState,
  AgentStatus,
  FontStyle,
  GeneratedScript,
  RawScriptScene,
  ScriptLanguage,
  StudioProjectSettings,
  TimelineScene,
  VisualEffect,
  VoiceName,
} from './types';
import { safeFetchJson } from './utils/safeFetch';
import type { RunJobStatus } from '../server/automationTypes';
import {
  CINEMATIC_BG_OPTIONS,
  DURATION_OPTIONS,
  INITIAL_AGENT_TEAM,
  NICHE_PRESETS,
  STARTER_SCRIPT,
  THEME_PRESETS,
  VOICE_OPTIONS,
} from './data/presets';
import {
  base64ToArrayBuffer,
  buildTimelineFromScript,
  estimateBaseDuration,
  extractAudioEnvelope,
} from './engine/agentPipeline';
import {
  exportReelVideo,
  scheduleProceduralBeat,
} from './engine/audioMixExporter';
import { StudioStage } from './components/StudioStage';
import { AgentTeamPanel } from './components/AgentTeamPanel';
import { TimelineEditor } from './components/TimelineEditor';
import { AutomationPanel } from './components/AutomationPanel';

type ActiveTab = 'studio' | 'automation' | 'agents' | 'timeline' | 'reference';

const STORAGE_KEY = 'kinetic-reel-studio-v1';

const DEFAULT_SETTINGS: StudioProjectSettings = {
  nicheId: 'shayari-romance',
  customTopic: '',
  language: 'hinglish',
  voice: 'Charon',
  speed: 1.3,
  targetDurationSec: 15,
  themeId: 'reference-crimson-cyan',
  bgStyle: 'smoke-beams',
  handle: '',
  includeBeat: true,
  beatVolume: 0.45,
  voiceVolume: 1.0,
  showOutroHandle: true,
  exportResolution: '720p',
};

function loadInitialState(): {
  settings: StudioProjectSettings;
  script: GeneratedScript;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { settings: DEFAULT_SETTINGS, script: STARTER_SCRIPT };
    const parsed = JSON.parse(raw);
    return {
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {}),
        // Ensure speed & bgStyle are valid
        speed: Math.min(2.0, Math.max(0.8, Number(parsed.settings?.speed) || 1.3)),
        bgStyle: parsed.settings?.bgStyle || 'smoke-beams',
        targetDurationSec: Number(parsed.settings?.targetDurationSec) || 15,
      },
      script:
        parsed.script?.scenes?.length > 0 ? parsed.script : STARTER_SCRIPT,
    };
  } catch {
    return { settings: DEFAULT_SETTINGS, script: STARTER_SCRIPT };
  }
}

export default function App() {
  const initial = useMemo(() => loadInitialState(), []);

  const [tab, setTab] = useState<ActiveTab>('automation');
  const [settings, setSettings] = useState<StudioProjectSettings>(initial.settings);
  const [script, setScript] = useState<GeneratedScript>(initial.script);
  const [agents, setAgents] = useState<AgentSkillState[]>(INITIAL_AGENT_TEAM);
  const [postingNow, setPostingNow] = useState(false);
  const [postNotice, setPostNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [automationRefreshKey, setAutomationRefreshKey] = useState(0);

  // Real decoded audio buffers (kept in refs/state cleanly)
  const [voiceBuffer, setVoiceBuffer] = useState<AudioBuffer | null>(null);
  const [bgmBuffer, setBgmBuffer] = useState<AudioBuffer | null>(null);
  const [bgmName, setBgmName] = useState<string>('');
  const [envelope, setEnvelope] = useState<number[]>(() =>
    extractAudioEnvelope(null, 240),
  );
  const [baseDurationSec, setBaseDurationSec] = useState<number>(() =>
    estimateBaseDuration(initial.script),
  );

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentBaseTime, setCurrentBaseTime] = useState(0);
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  // Pipeline & export state
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportState, setExportState] = useState<{
    open: boolean;
    running: boolean;
    progress: number;
    downloadUrl: string | null;
    filename: string;
    durationSec: number;
    error: string | null;
  }>({
    open: false,
    running: false,
    progress: 0,
    downloadUrl: null,
    filename: '',
    durationSec: 0,
    error: null,
  });

  // Web Audio playback refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeNodesRef = useRef<AudioBufferSourceNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartBaseRef = useRef<number>(0);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);

  const selectedNiche = useMemo(
    () => NICHE_PRESETS.find((n) => n.id === settings.nicheId) || NICHE_PRESETS[0],
    [settings.nicheId],
  );

  const selectedTheme = useMemo(
    () => THEME_PRESETS.find((t) => t.id === settings.themeId) || THEME_PRESETS[0],
    [settings.themeId],
  );

  const timeline: TimelineScene[] = useMemo(
    () => buildTimelineFromScript(script, baseDurationSec, envelope),
    [script, baseDurationSec, envelope],
  );

  // Persist lightweight project preferences & script locally
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ settings, script }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [settings, script]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (exportState.downloadUrl) {
        URL.revokeObjectURL(exportState.downloadUrl);
      }
    };
  }, [exportState.downloadUrl]);

  const updateAgent = useCallback(
    (id: AgentId, status: AgentStatus, detail: string) => {
      setAgents((prev) =>
        prev.map((a) => (a.id === id ? { ...a, status, detail } : a)),
      );
    },
    [],
  );

  const stopPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    for (const node of activeNodesRef.current) {
      try {
        node.stop();
      } catch {
        // already stopped
      }
    }
    activeNodesRef.current = [];
    setIsPlaying(false);
  }, []);

  const ensureAudioContext = useCallback(async (): Promise<AudioContext> => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = new AudioContext();
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const startPlaybackFrom = useCallback(
    async (fromBaseSec: number) => {
      stopPlayback();

      const safeFrom = fromBaseSec >= baseDurationSec - 0.08 ? 0 : Math.max(0, fromBaseSec);
      const remainingBase = Math.max(0.1, baseDurationSec - safeFrom);
      const remainingReal = remainingBase / Math.max(0.5, settings.speed);

      if (!muted) {
        try {
          const ctx = await ensureAudioContext();
          const now = ctx.currentTime + 0.03;

          if (voiceBuffer) {
            const vSrc = ctx.createBufferSource();
            vSrc.buffer = voiceBuffer;
            vSrc.playbackRate.value = settings.speed;
            const vGain = ctx.createGain();
            vGain.gain.value = Math.max(0, Math.min(1.5, settings.voiceVolume));
            vSrc.connect(vGain);
            vGain.connect(ctx.destination);
            const offsetInVoice = Math.min(voiceBuffer.duration - 0.02, safeFrom);
            if (offsetInVoice >= 0) {
              vSrc.start(now, offsetInVoice);
              activeNodesRef.current.push(vSrc);
            }
          }

          if (bgmBuffer) {
            const bSrc = ctx.createBufferSource();
            bSrc.buffer = bgmBuffer;
            bSrc.loop = true;
            const bGain = ctx.createGain();
            bGain.gain.value = Math.max(0, Math.min(0.6, settings.beatVolume * 0.55));
            bSrc.connect(bGain);
            bGain.connect(ctx.destination);
            bSrc.start(now, safeFrom % Math.max(1, bgmBuffer.duration));
            bSrc.stop(now + remainingReal + 0.15);
            activeNodesRef.current.push(bSrc);
          } else if (settings.includeBeat) {
            scheduleProceduralBeat(
              ctx,
              ctx.destination,
              now,
              remainingReal,
              settings.beatVolume,
              timeline.map((sc) => ({
                ...sc,
                startSec: sc.startSec - safeFrom,
              })),
              settings.speed,
            );
          }
        } catch {
          // Continue visual playback even if audio autoplay blocked
        }
      }

      playStartWallRef.current = performance.now();
      playStartBaseRef.current = safeFrom;
      setCurrentBaseTime(safeFrom);
      setIsPlaying(true);

      const tick = () => {
        const elapsedReal = (performance.now() - playStartWallRef.current) / 1000;
        const nextBase = playStartBaseRef.current + elapsedReal * settings.speed;
        if (nextBase >= baseDurationSec) {
          setCurrentBaseTime(baseDurationSec);
          stopPlayback();
          return;
        }
        setCurrentBaseTime(nextBase);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [
      stopPlayback,
      baseDurationSec,
      settings.speed,
      settings.voiceVolume,
      settings.beatVolume,
      settings.includeBeat,
      muted,
      ensureAudioContext,
      voiceBuffer,
      bgmBuffer,
      timeline,
    ],
  );

  // Stop audio cleanly on unmount
  useEffect(() => {
    return () => {
      stopPlayback();
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [stopPlayback]);

  // If user toggles mute or changes speed while playing, restart smoothly at current position
  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (isPlaying) {
        stopPlayback();
      }
      return next;
    });
  }, [isPlaying, stopPlayback]);

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlaybackFrom(currentBaseTime);
    }
  }, [isPlaying, stopPlayback, startPlaybackFrom, currentBaseTime]);

  const handleRestart = useCallback(() => {
    startPlaybackFrom(0);
  }, [startPlaybackFrom]);

  const handleSeek = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(baseDurationSec, sec));
      setCurrentBaseTime(clamped);
      if (isPlaying) {
        startPlaybackFrom(clamped);
      }
    },
    [baseDurationSec, isPlaying, startPlaybackFrom],
  );

  const handleSelectNiche = useCallback((nicheId: string) => {
    const preset = NICHE_PRESETS.find((n) => n.id === nicheId);
    if (!preset) return;
    setSettings((prev) => ({
      ...prev,
      nicheId: preset.id,
      voice: preset.defaultVoice,
      themeId: preset.defaultThemeId,
    }));
  }, []);

  // Run local editing agents (Agents 3–6) with zero external API keys
  const runLocalEditingAgents = useCallback(
    async (nextScript: GeneratedScript, decodedAudio: AudioBuffer | null) => {
      const realBaseDuration = decodedAudio
        ? decodedAudio.duration
        : estimateBaseDuration(nextScript);

      updateAgent('beat-director', 'working', 'Scanning waveform peaks...');
      await new Promise((r) => setTimeout(r, 220));
      const env = extractAudioEnvelope(decodedAudio, 240);
      setEnvelope(env);
      setBaseDurationSec(realBaseDuration);
      updateAgent(
        'beat-director',
        'done',
        `Locked ${nextScript.scenes.length} beats · ${(realBaseDuration / settings.speed).toFixed(1)}s @ ${settings.speed.toFixed(1)}x`,
      );

      updateAgent('type-designer', 'working', 'Pairing fonts & swash tails...');
      await new Promise((r) => setTimeout(r, 180));
      updateAgent(
        'type-designer',
        'done',
        `Styled ${nextScript.scenes.length} kinetic cards`,
      );

      updateAgent('vfx-compositor', 'working', 'Compositing glows & drops...');
      await new Promise((r) => setTimeout(r, 180));
      const drops = nextScript.scenes.filter(
        (s) => s.flashBefore || s.effect === 'flash-burst',
      ).length;
      updateAgent(
        'vfx-compositor',
        'done',
        `${selectedTheme.name} · ${drops} flash drop${drops === 1 ? '' : 's'}`,
      );

      updateAgent(
        'master-editor',
        'done',
        `Ready to export @ ${settings.speed.toFixed(1)}x`,
      );
    },
    [selectedTheme.name, settings.speed, updateAgent],
  );

  // Full Voice Generation helper (Gemini TTS API)
  const synthesizeVoice = useCallback(
    async (spokenText: string, voice: VoiceName, lang: ScriptLanguage, styleNote: string) => {
      updateAgent('voice-artist', 'working', `Synthesizing ${voice} voice...`);
      const voiceRes = await safeFetchJson<{
        audioBase64?: string;
        voiceUsed?: string;
        error?: string;
      }>('/api/voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: spokenText,
          voice,
          style: styleNote,
          language: lang,
        }),
      });
      if (!voiceRes.ok || !voiceRes.data) {
        throw new Error(voiceRes.error || 'Voice generation failed.');
      }
      if (!voiceRes.data.audioBase64) {
        throw new Error('Server returned empty voice audio.');
      }

      const rawBuf = base64ToArrayBuffer(voiceRes.data.audioBase64);
      const ctx = await ensureAudioContext();
      const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
      setVoiceBuffer(decoded);
      updateAgent(
        'voice-artist',
        'done',
        `${voiceRes.data.voiceUsed || voice} · ${decoded.duration.toFixed(1)}s base`,
      );
      return decoded;
    },
    [ensureAudioContext, updateAgent],
  );

  // Full Team Pipeline: Script (Gemini) -> Voice (Gemini TTS) -> Local Agents (No API)
  const handleGenerateAll = useCallback(async () => {
    stopPlayback();
    setErrorMsg(null);
    setIsGenerating(true);

    setAgents(INITIAL_AGENT_TEAM);

    try {
      // Agent 1: Script Writer (Gemini API)
      updateAgent(
        'script-writer',
        'working',
        `Writing ${selectedNiche.label} reel script...`,
      );

      const scriptRes = await safeFetchJson<{
        title?: string;
        spokenText: string;
        scenes: RawScriptScene[];
        error?: string;
      }>('/api/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nicheLabel: selectedNiche.label,
          nicheTagline: selectedNiche.tagline,
          topic: settings.customTopic || selectedNiche.defaultTopic,
          language: settings.language,
          targetDurationSec: settings.targetDurationSec,
          speed: settings.speed,
        }),
      });
      if (!scriptRes.ok || !scriptRes.data) {
        throw new Error(scriptRes.error || 'Script generation failed.');
      }
      const scriptData = scriptRes.data;

      const newScript: GeneratedScript = {
        title: scriptData.title || selectedNiche.label,
        nicheId: selectedNiche.id,
        language: settings.language,
        spokenText: scriptData.spokenText,
        scenes: scriptData.scenes,
      };
      setScript(newScript);
      updateAgent(
        'script-writer',
        'done',
        `"${newScript.title}" · ${newScript.scenes.length} beats`,
      );

      // Agent 2: Voice Artist (Gemini TTS)
      const decodedAudio = await synthesizeVoice(
        newScript.spokenText,
        settings.voice,
        settings.language,
        selectedNiche.defaultStyleNote,
      );

      // Agents 3–6: Local editing pipeline (Zero external API)
      await runLocalEditingAgents(newScript, decodedAudio);

      // Auto-preview from start!
      setCurrentBaseTime(0);
      setTimeout(() => {
        startPlaybackFrom(0);
      }, 150);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setAgents((prev) =>
        prev.map((a) =>
          a.status === 'working' ? { ...a, status: 'error', detail: msg.slice(0, 48) } : a,
        ),
      );
    } finally {
      setIsGenerating(false);
    }
  }, [
    stopPlayback,
    selectedNiche,
    settings,
    updateAgent,
    synthesizeVoice,
    runLocalEditingAgents,
    startPlaybackFrom,
  ]);

  const handleRegenerateVoiceOnly = useCallback(async () => {
    if (!script.spokenText.trim()) return;
    stopPlayback();
    setErrorMsg(null);
    setIsGenerating(true);
    try {
      const decoded = await synthesizeVoice(
        script.spokenText,
        settings.voice,
        settings.language,
        selectedNiche.defaultStyleNote,
      );
      await runLocalEditingAgents(script, decoded);
      setCurrentBaseTime(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      updateAgent('voice-artist', 'error', msg.slice(0, 48));
    } finally {
      setIsGenerating(false);
    }
  }, [
    script,
    settings.voice,
    settings.language,
    selectedNiche.defaultStyleNote,
    stopPlayback,
    synthesizeVoice,
    runLocalEditingAgents,
    updateAgent,
  ]);

  // Local Agent: Remix typography & VFX styles without any API call
  const handleShuffleStyles = useCallback(() => {
    const fonts: FontStyle[] = [
      'extended',
      'serif-flourish',
      'condensed-italic',
      'heavy-impact',
    ];
    const effects: VisualEffect[] = [
      'glow-pop',
      'flourish-draw',
      'streak-sweep',
      'rgb-split',
      'stack-echo',
    ];
    const tones: Array<'primary' | 'secondary' | 'white'> = [
      'primary',
      'secondary',
      'white',
    ];
    const remixed: GeneratedScript = {
      ...script,
      scenes: script.scenes.map((s, idx) => ({
        ...s,
        tone: tones[(idx + Math.floor(Math.random() * 3)) % 3],
        fontStyle: fonts[(idx + Math.floor(Math.random() * fonts.length)) % fonts.length],
        effect:
          idx === Math.floor(script.scenes.length / 2)
            ? 'flash-burst'
            : effects[Math.floor(Math.random() * effects.length)],
        flashBefore: idx === Math.floor(script.scenes.length / 2),
      })),
    };
    setScript(remixed);
    updateAgent('type-designer', 'done', 'Remixed font & color pairing');
    updateAgent('vfx-compositor', 'done', 'Refreshed transitions locally');
  }, [script, updateAgent]);

  const handleResyncLocal = useCallback(async () => {
    await runLocalEditingAgents(script, voiceBuffer);
  }, [runLocalEditingAgents, script, voiceBuffer]);

  // Custom local BGM upload (zero API key)
  const handleUploadBgm = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const ctx = await ensureAudioContext();
      const ab = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      setBgmBuffer(decoded);
      setBgmName(file.name);
      setSettings((prev) => ({ ...prev, includeBeat: true }));
    } catch {
      setErrorMsg('Could not decode that audio file. Please pick an MP3, WAV, or M4A file.');
    }
    e.target.value = '';
  };

  // Timeline editing handlers
  const handleUpdateScene = (index: number, patch: Partial<RawScriptScene>) => {
    setScript((prev) => ({
      ...prev,
      scenes: prev.scenes.map((sc, i) => (i === index ? { ...sc, ...patch } : sc)),
    }));
  };

  const handleAddScene = () => {
    setScript((prev) => ({
      ...prev,
      scenes: [
        ...prev.scenes,
        {
          word: 'NEW',
          tone: prev.scenes.length % 2 === 0 ? 'primary' : 'secondary',
          fontStyle: 'extended',
          effect: 'glow-pop',
          weight: 1.0,
        },
      ],
    }));
  };

  const handleDeleteScene = (index: number) => {
    setScript((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((_, i) => i !== index),
    }));
  };

  // Agent 6: Browser-native 9:16 Video Export at 1.3x speed
  const handleExportVideo = async () => {
    stopPlayback();
    if (exportState.downloadUrl) {
      URL.revokeObjectURL(exportState.downloadUrl);
    }
    setExportState({
      open: true,
      running: true,
      progress: 0,
      downloadUrl: null,
      filename: '',
      durationSec: 0,
      error: null,
    });
    updateAgent('master-editor', 'working', `Rendering ${settings.exportResolution} @ ${settings.speed.toFixed(1)}x...`);

    const dims =
      settings.exportResolution === '1080p'
        ? { width: 1080, height: 1920 }
        : { width: 720, height: 1280 };

    try {
      const result = await exportReelVideo({
        width: dims.width,
        height: dims.height,
        speed: settings.speed,
        baseDurationSec,
        scenes: timeline,
        envelope,
        theme: selectedTheme,
        bgStyle: settings.bgStyle,
        handle: settings.handle,
        showOutroHandle: settings.showOutroHandle,
        voiceBuffer,
        bgmBuffer,
        includeBeat: settings.includeBeat,
        beatVolume: settings.beatVolume,
        voiceVolume: settings.voiceVolume,
        onProgress: (pct) => {
          setExportState((prev) => ({ ...prev, progress: pct }));
        },
      });

      const url = URL.createObjectURL(result.blob);
      const safeSlug = script.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'kinetic-reel';
      const filename = `${safeSlug}-${settings.speed.toFixed(1)}x.${result.extension}`;

      updateAgent(
        'master-editor',
        'done',
        `Exported ${filename} (${result.durationSec.toFixed(1)}s)`,
      );

      setExportState({
        open: true,
        running: false,
        progress: 100,
        downloadUrl: url,
        filename,
        durationSec: result.durationSec,
        error: null,
      });

      // Trigger automatic download
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateAgent('master-editor', 'error', msg.slice(0, 48));
      setExportState((prev) => ({
        ...prev,
        running: false,
        error: msg,
      }));
    }
  };

  const handleHeaderPostNow = async () => {
    setPostingNow(true);
    setPostNotice(null);
    setTab('automation');
    try {
      const startRes = await safeFetchJson<{
        ok?: boolean;
        accepted?: boolean;
        jobId?: string;
        message?: string;
        job?: RunJobStatus;
        error?: string;
      }>('/api/automation/run-now', { method: 'POST' }, 30_000);

      setAutomationRefreshKey((k) => k + 1);
      if (!startRes.ok || !startRes.data) {
        setPostNotice({
          type: 'error',
          text: startRes.error || 'Could not start Post Now job.',
        });
        return;
      }

      // Poll live job status until Facebook returns actual per-page publishing results
      let attempts = 0;
      const maxAttempts = 300; // up to ~10 minutes safely for multi-page unique reels
      while (attempts < maxAttempts) {
        await new Promise((r) => setTimeout(r, 2000));
        attempts += 1;
        const pollRes = await safeFetchJson<{
          ok?: boolean;
          isRunning?: boolean;
          job?: RunJobStatus;
        }>('/api/automation/run-status', undefined, 20_000);

        if (!pollRes.ok || !pollRes.data?.job) {
          continue;
        }
        const job = pollRes.data.job;
        if (job.status === 'running' || pollRes.data.isRunning) {
          continue;
        }

        setAutomationRefreshKey((k) => k + 1);
        const posted = job.pageResults.filter((r) => r.status === 'posted');
        const failed = job.pageResults.filter((r) => r.status === 'failed');

        if (job.status === 'completed' && posted.length > 0) {
          const ids = posted
            .map((r) => `${r.pageName} (ID: ${r.reelId || 'n/a'})`)
            .join(', ');
          setPostNotice({
            type: 'success',
            text: `Facebook confirmed ${posted.length} published Reel(s): ${ids}`,
          });
        } else if (job.status === 'partial') {
          const okList = posted.map((r) => `${r.pageName} (${r.reelId})`).join(', ');
          const errList = failed.map((r) => `${r.pageName}: ${r.error}`).join(' | ');
          setPostNotice({
            type: 'error',
            text: `Partial result — Posted: ${okList}. Failed: ${errList}`,
          });
        } else {
          const errList =
            failed.length > 0
              ? failed.map((r) => `${r.pageName}: ${r.error}`).join(' | ')
              : job.error || 'Facebook publishing failed.';
          setPostNotice({
            type: 'error',
            text: `Post Now failed — ${errList}`,
          });
        }
        return;
      }

      setPostNotice({
        type: 'error',
        text: 'Still processing in background. Check the Activity Log below for real Facebook API results.',
      });
    } catch (err) {
      setPostNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to publish reel.',
      });
    } finally {
      setPostingNow(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 px-5 lg:px-7 bg-[#09090B]/95 backdrop-blur-md border-b border-zinc-800/90 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setTab('automation')}
          className="font-display text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Reel Growth AI
        </button>

        <nav className="flex items-center gap-6 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'automation', label: 'Growth AI' },
              { id: 'studio', label: 'Studio' },
              { id: 'agents', label: 'Agents' },
              { id: 'timeline', label: 'Timeline' },
              { id: 'reference', label: 'Reference' },
            ] as Array<{ id: ActiveTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
                tab === item.id
                  ? 'text-white border-red-500'
                  : 'text-zinc-400 border-transparent hover:text-zinc-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <button
          type="button"
          onClick={handleHeaderPostNow}
          disabled={postingNow}
          className="h-9 px-4 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-60 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {postingNow ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Posting Reel...</span>
            </>
          ) : (
            <>
              <Send className="w-3.5 h-3.5" />
              <span>Post Now</span>
            </>
          )}
        </button>
      </header>

      {postNotice && (
        <div
          className={`mx-5 lg:mx-7 mt-4 rounded-lg px-4 py-3 border flex items-start justify-between gap-3 text-xs ${
            postNotice.type === 'error'
              ? 'bg-red-950/50 border-red-500/40 text-red-200'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
          }`}
        >
          <span>{postNotice.text}</span>
          <button
            type="button"
            onClick={() => setPostNotice(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Inline error notice if Gemini or audio fails */}
      {errorMsg && (
        <div className="mx-5 lg:mx-7 mt-4 bg-red-950/50 border border-red-500/40 rounded-lg px-4 py-3 flex items-start justify-between gap-3 text-xs text-red-200">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-red-300 hover:text-white cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 px-5 lg:px-7 py-6">
        {tab === 'studio' && (
          <div className="max-w-[1440px] mx-auto grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)_320px] gap-6 items-start">
            {/* LEFT COLUMN: Niche, Topic, Language, Voice & 1.3x Speed */}
            <section className="bg-[#111114] border border-zinc-800/90 rounded-xl p-5 space-y-5">
              {/* Niche Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold text-zinc-100">
                    Select Niche
                  </label>
                  <span className="text-[11px] text-zinc-500">
                    {NICHE_PRESETS.length} styles
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {NICHE_PRESETS.map((niche) => {
                    const active = niche.id === settings.nicheId;
                    return (
                      <button
                        key={niche.id}
                        type="button"
                        onClick={() => handleSelectNiche(niche.id)}
                        className={`text-left px-2.5 py-2 rounded-md border text-xs transition-colors truncate cursor-pointer ${
                          active
                            ? 'bg-red-600/15 border-red-500/80 text-white font-semibold'
                            : 'bg-[#09090B] border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                        }`}
                      >
                        {niche.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-zinc-500 leading-relaxed">
                  {selectedNiche.tagline}
                </p>
              </div>

              {/* Topic / Custom Prompt */}
              <div className="space-y-1.5">
                <label
                  htmlFor="topic-input"
                  className="text-xs font-medium text-zinc-300"
                >
                  Topic or Hook (Optional)
                </label>
                <textarea
                  id="topic-input"
                  value={settings.customTopic}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, customTopic: e.target.value }))
                  }
                  placeholder={selectedNiche.defaultTopic}
                  rows={2}
                  className="w-full bg-[#09090B] border border-zinc-800 rounded-md px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500 resize-none"
                />
              </div>

              {/* Language & Voice */}
              <div className="grid grid-cols-1 gap-3.5">
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300 block">
                    Language
                  </span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-[#09090B] border border-zinc-800 rounded-md">
                    {(
                      [
                        { id: 'hinglish', label: 'Hinglish' },
                        { id: 'hindi', label: 'Hindi' },
                        { id: 'english', label: 'English' },
                      ] as Array<{ id: ScriptLanguage; label: string }>
                    ).map((lang) => (
                      <button
                        key={lang.id}
                        type="button"
                        onClick={() =>
                          setSettings((prev) => ({ ...prev, language: lang.id }))
                        }
                        className={`py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                          settings.language === lang.id
                            ? 'bg-zinc-800 text-white'
                            : 'text-zinc-500 hover:text-zinc-200'
                        }`}
                      >
                        {lang.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="voice-select"
                    className="text-xs font-medium text-zinc-300"
                  >
                    Voice Persona
                  </label>
                  <select
                    id="voice-select"
                    value={settings.voice}
                    onChange={(e) =>
                      setSettings((prev) => ({
                        ...prev,
                        voice: e.target.value as VoiceName,
                      }))
                    }
                    className="w-full h-9 bg-[#09090B] border border-zinc-800 rounded-md px-3 text-xs text-zinc-100 focus:outline-none focus:border-red-500"
                  >
                    {VOICE_OPTIONS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.vibe}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Duration Selector (Final Output Duration at selected speed) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300">
                    Video Duration
                  </span>
                  <span className="text-[11px] font-mono-tabular text-zinc-500">
                    Target @ {settings.speed.toFixed(1)}x
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 bg-[#09090B] border border-zinc-800 rounded-md">
                  {DURATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.sec}
                      type="button"
                      onClick={() => {
                        setSettings((prev) => ({
                          ...prev,
                          targetDurationSec: opt.sec,
                        }));
                        if (!voiceBuffer) {
                          setBaseDurationSec(opt.sec * settings.speed);
                        }
                      }}
                      className={`py-1.5 text-xs font-mono-tabular font-medium rounded transition-colors cursor-pointer ${
                        settings.targetDurationSec === opt.sec
                          ? 'bg-red-600/85 text-white'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Speed Control (Default 1.3x) */}
              <div className="space-y-2 pt-1 border-t border-zinc-800/70">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="speed-slider"
                    className="text-xs font-medium text-zinc-300"
                  >
                    Video & Voice Speed
                  </label>
                  <div className="flex items-center gap-2">
                    {Math.abs(settings.speed - 1.3) > 0.01 && (
                      <button
                        type="button"
                        onClick={() => setSettings((prev) => ({ ...prev, speed: 1.3 }))}
                        className="text-[11px] text-red-400 hover:text-red-300 underline-offset-2 hover:underline cursor-pointer"
                      >
                        Reset 1.3x
                      </button>
                    )}
                    <span className="text-xs font-mono-tabular font-semibold text-white">
                      {settings.speed.toFixed(1)}x
                    </span>
                  </div>
                </div>
                <input
                  id="speed-slider"
                  type="range"
                  min={0.9}
                  max={1.6}
                  step={0.1}
                  value={settings.speed}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      speed: Number(e.target.value),
                    }))
                  }
                  className="w-full studio-range"
                />
                <div className="flex justify-between text-[11px] text-zinc-500 font-mono-tabular">
                  <span>0.9x</span>
                  <span className="text-red-400 font-semibold">1.3x Target</span>
                  <span>1.6x</span>
                </div>
              </div>

              {/* Primary Generate Action */}
              <button
                type="button"
                onClick={handleGenerateAll}
                disabled={isGenerating}
                className="w-full h-11 rounded-md bg-zinc-100 hover:bg-white disabled:opacity-60 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Agents Generating...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" />
                    <span>Generate Script & Voice</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-zinc-500 text-center">
                Script & voice via Gemini · Editing & 1.3x render run locally
              </p>
            </section>

            {/* CENTER COLUMN: 9:16 Live Canvas Stage */}
            <section className="flex flex-col items-center gap-3 py-1">
              <div className="text-center space-y-0.5 mb-1">
                <h2 className="text-sm font-semibold text-zinc-100">
                  {script.title}
                </h2>
                <p className="text-xs text-zinc-500">
                  {selectedNiche.label} · {script.scenes.length} beats · {selectedTheme.name}
                </p>
              </div>

              <StudioStage
                scenes={timeline}
                envelope={envelope}
                theme={selectedTheme}
                bgStyle={settings.bgStyle}
                handle={settings.handle}
                showOutroHandle={settings.showOutroHandle}
                speed={settings.speed}
                baseDurationSec={baseDurationSec}
                currentBaseTime={currentBaseTime}
                isPlaying={isPlaying}
                hasVoiceAudio={Boolean(voiceBuffer)}
                muted={muted}
                onTogglePlay={handleTogglePlay}
                onRestart={handleRestart}
                onSeekBaseTime={handleSeek}
                onToggleMute={handleToggleMute}
                onActiveSceneChange={setActiveSceneId}
              />
            </section>

            {/* RIGHT COLUMN: Agent Roster + Style & Audio Mix */}
            <aside className="space-y-5">
              <div className="bg-[#111114] border border-zinc-800/90 rounded-xl p-4">
                <AgentTeamPanel agents={agents} variant="compact" />
              </div>

              <div className="bg-[#111114] border border-zinc-800/90 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Look & Audio Mix
                  </h3>
                  <button
                    type="button"
                    onClick={handleShuffleStyles}
                    className="text-[11px] text-zinc-400 hover:text-white underline-offset-2 hover:underline cursor-pointer"
                  >
                    Remix styles
                  </button>
                </div>

                {/* Color Theme Swatches */}
                <div className="space-y-1.5">
                  <span className="text-xs text-zinc-400 block">Color Grade</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {THEME_PRESETS.map((t) => {
                      const active = t.id === settings.themeId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setSettings((prev) => ({ ...prev, themeId: t.id }))
                          }
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-md border text-xs transition-colors cursor-pointer ${
                            active
                              ? 'border-zinc-200 bg-zinc-800/80 text-white font-medium'
                              : 'border-zinc-800 bg-[#09090B] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                          }`}
                        >
                          <span className="flex -space-x-1 shrink-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ backgroundColor: t.primaryColor }}
                            />
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ backgroundColor: t.secondaryColor }}
                            />
                          </span>
                          <span className="truncate">{t.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Cinematic Background Theme */}
                <div className="space-y-1.5">
                  <span className="text-xs text-zinc-400 block">
                    Cinematic Background
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {CINEMATIC_BG_OPTIONS.map((bg) => {
                      const active = bg.id === settings.bgStyle;
                      return (
                        <button
                          key={bg.id}
                          type="button"
                          onClick={() =>
                            setSettings((prev) => ({ ...prev, bgStyle: bg.id }))
                          }
                          title={bg.description}
                          className={`px-2.5 py-2 rounded-md border text-left text-xs transition-colors truncate cursor-pointer ${
                            active
                              ? 'border-red-500/80 bg-red-600/15 text-white font-medium'
                              : 'border-zinc-800 bg-[#09090B] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                          }`}
                        >
                          {bg.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Watermark handle */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="handle-input"
                    className="text-xs text-zinc-400 block"
                  >
                    Text Watermark (Optional)
                  </label>
                  <input
                    id="handle-input"
                    type="text"
                    value={settings.handle}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, handle: e.target.value }))
                    }
                    placeholder="Leave empty for clean video"
                    className="w-full h-8 bg-[#09090B] border border-zinc-800 rounded-md px-2.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                  />
                </div>

                {/* Background Audio Controls */}
                <div className="space-y-2.5 pt-1 border-t border-zinc-800/70">
                  <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
                    <span className="flex items-center gap-1.5">
                      <Music2 className="w-3.5 h-3.5 text-zinc-500" />
                      Sub-bass Beat / Music
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.includeBeat}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          includeBeat: e.target.checked,
                        }))
                      }
                      className="accent-red-500 w-4 h-4 cursor-pointer"
                    />
                  </label>

                  <div className="flex items-center gap-2">
                    <input
                      ref={bgmInputRef}
                      type="file"
                      accept="audio/*"
                      onChange={handleUploadBgm}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => bgmInputRef.current?.click()}
                      className="flex-1 h-8 px-2.5 rounded-md border border-zinc-800 bg-[#09090B] hover:border-zinc-700 text-[11px] text-zinc-300 flex items-center justify-center gap-1.5 transition-colors truncate cursor-pointer"
                    >
                      <Upload className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {bgmName ? bgmName : 'Upload custom music'}
                      </span>
                    </button>
                    {bgmBuffer && (
                      <button
                        type="button"
                        onClick={() => {
                          setBgmBuffer(null);
                          setBgmName('');
                        }}
                        className="h-8 w-8 rounded-md border border-zinc-800 bg-[#09090B] text-zinc-500 hover:text-zinc-200 flex items-center justify-center cursor-pointer"
                        title="Remove custom music"
                        aria-label="Remove custom music"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Export Quality */}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-zinc-400">Export Resolution</span>
                    <div className="flex items-center gap-1 p-0.5 bg-[#09090B] border border-zinc-800 rounded">
                      {(['720p', '1080p'] as const).map((res) => (
                        <button
                          key={res}
                          type="button"
                          onClick={() =>
                            setSettings((prev) => ({ ...prev, exportResolution: res }))
                          }
                          className={`px-2 py-1 text-[11px] font-mono-tabular rounded transition-colors cursor-pointer ${
                            settings.exportResolution === res
                              ? 'bg-zinc-800 text-white'
                              : 'text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          {res}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        )}

        {tab === 'automation' && (
          <AutomationPanel externalRefreshKey={automationRefreshKey} />
        )}

        {tab === 'agents' && (
          <AgentTeamPanel
            agents={agents}
            variant="full"
            onResyncLocal={handleResyncLocal}
            onShuffleStyles={handleShuffleStyles}
            isBusy={isGenerating}
          />
        )}

        {tab === 'timeline' && (
          <TimelineEditor
            spokenText={script.spokenText}
            scenes={timeline}
            speed={settings.speed}
            activeSceneId={activeSceneId}
            onChangeSpokenText={(spokenText) =>
              setScript((prev) => ({ ...prev, spokenText }))
            }
            onUpdateScene={handleUpdateScene}
            onAddScene={handleAddScene}
            onDeleteScene={handleDeleteScene}
            onSeekToScene={(scene) => {
              setTab('studio');
              handleSeek(scene.startSec);
            }}
            onRegenerateVoiceOnly={handleRegenerateVoiceOnly}
            isBusy={isGenerating}
          />
        )}

        {tab === 'reference' && (
          <div className="max-w-5xl mx-auto space-y-6">
            <div className="pb-5 border-b border-zinc-800">
              <h1 className="text-2xl font-display font-semibold text-zinc-100 tracking-tight">
                Reference Style Comparison
              </h1>
              <p className="text-sm text-zinc-400 mt-1">
                Compare your uploaded reference reel beside your locally edited kinetic output
                rendering at {settings.speed.toFixed(1)}x speed.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start justify-items-center">
              <div className="flex flex-col items-center gap-3 w-full">
                <div className="text-xs font-medium text-zinc-400 flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5" />
                  <span>Uploaded Reference Video</span>
                </div>
                <div className="w-full max-w-[320px] aspect-[9/16] bg-black rounded-xl overflow-hidden border border-zinc-800">
                  <video
                    src="/assets/aistudio/VID_20261228_045232_895_ae17e07b.mp4"
                    controls
                    loop
                    playsInline
                    className="w-full h-full object-contain bg-black"
                  />
                </div>
              </div>

              <div className="flex flex-col items-center gap-3 w-full">
                <div className="text-xs font-medium text-zinc-400 flex items-center gap-1.5">
                  <Play className="w-3.5 h-3.5" />
                  <span>Your Generated Edit ({settings.speed.toFixed(1)}x)</span>
                </div>
                <StudioStage
                  scenes={timeline}
                  envelope={envelope}
                  theme={selectedTheme}
                  bgStyle={settings.bgStyle}
                  handle={settings.handle}
                  showOutroHandle={settings.showOutroHandle}
                  speed={settings.speed}
                  baseDurationSec={baseDurationSec}
                  currentBaseTime={currentBaseTime}
                  isPlaying={isPlaying}
                  hasVoiceAudio={Boolean(voiceBuffer)}
                  muted={muted}
                  onTogglePlay={handleTogglePlay}
                  onRestart={handleRestart}
                  onSeekBaseTime={handleSeek}
                  onToggleMute={handleToggleMute}
                />
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
