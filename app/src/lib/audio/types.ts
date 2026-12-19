// The contract of the native audio module (modules/learning-audio) and the shapes the JS layer shares. Kept free of any native import so
// the logic above it (voice choice, sentence player, dictation) is tested in Node with a fake implementation.
export type Lang = "en" | "zh";

/** One platform TTS voice exactly as Android reports it. `networkRequired` and `notInstalled` are platform facts, not guesses. */
export type VoiceInfo = { name: string; locale: string; quality: number; latency: number; networkRequired: boolean; notInstalled: boolean };

export type TtsResult = "ok" | "unavailable" | "no-voice" | "error";
export type PlayerStatus = { active: boolean; playing: boolean; positionMs: number; durationMs: number };
export type MicPermission = { status?: string; granted?: boolean; canAskAgain?: boolean };

export type AudioEventName = "onTtsStart" | "onTtsDone" | "onTtsError" | "onTtsStopped" | "onPlayerDone" | "onPlayerError" | "onRecordingStopped";

export interface AudioNative {
  ttsInfo(): Promise<{ available: boolean; engine?: string | null }>;
  ttsVoices(): Promise<VoiceInfo[]>;
  /** TextToSpeech.isLanguageAvailable: 0 language, 1 +country, 2 +variant, -1 missing data, -2 not supported. */
  ttsLanguageStatus(tag: string): Promise<number>;
  ttsSpeak(id: string, text: string, tag: string, voiceName: string | null, rate: number, strictRegion: boolean): Promise<TtsResult>;
  ttsStop(): Promise<void>;
  ttsSynthesize(id: string, text: string, tag: string, voiceName: string | null, path: string, strictRegion: boolean): Promise<TtsResult>;
  playFile(path: string, rate: number, startMs: number): Promise<number>;
  playerPause(): Promise<void>;
  playerResume(): Promise<void>;
  playerSeek(ms: number): Promise<void>;
  playerSetRate(rate: number): Promise<void>;
  playerStop(): Promise<void>;
  playerStatus(): Promise<PlayerStatus>;
  micStatus(): Promise<MicPermission>;
  micRequest(): Promise<MicPermission>;
  recStart(path: string): Promise<void>;
  recStop(): Promise<{ durationMs: number; path: string | null }>;
  recStatus(): Promise<{ recording: boolean; elapsedMs: number }>;
  /** Subscribe to a native event; returns the unsubscribe function. */
  on(name: AudioEventName, cb: (e: any) => void): () => void;
}
