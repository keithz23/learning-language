// Binds the AudioNative contract to the local Expo module (modules/learning-audio). The only file that touches the native module.
// Where the module is absent (tests, other platforms) every call reports "unavailable"; nothing throws at import time.
import { Directory, File, Paths } from "expo-file-system";
import type { AudioEventName, AudioNative } from "./types.ts";

let mod: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  mod = require("expo").requireNativeModule("LearningAudio");
} catch {
  mod = null;
}

const none = async () => undefined as any;
export const native: AudioNative = mod
  ? {
      ttsInfo: () => mod.ttsInfo(),
      ttsVoices: async () => (await mod.ttsVoices()) ?? [],
      ttsLanguageStatus: (tag) => mod.ttsLanguageStatus(tag),
      ttsSpeak: (id, text, tag, voice, rate, strict) => mod.ttsSpeak(id, text, tag, voice, rate, strict),
      ttsStop: () => mod.ttsStop(),
      ttsSynthesize: (id, text, tag, voice, path, strict) => mod.ttsSynthesize(id, text, tag, voice, path, strict),
      playFile: (path, rate, startMs) => mod.playFile(path, rate, startMs),
      playerPause: () => mod.playerPause(),
      playerResume: () => mod.playerResume(),
      playerSeek: (ms) => mod.playerSeek(ms),
      playerSetRate: (r) => mod.playerSetRate(r),
      playerStop: () => mod.playerStop(),
      playerStatus: () => mod.playerStatus(),
      micStatus: () => mod.micStatus(),
      micRequest: () => mod.micRequest(),
      recStart: (path) => mod.recStart(path),
      recStop: () => mod.recStop(),
      recStatus: () => mod.recStatus(),
      on: (name: AudioEventName, cb) => { const sub = mod.addListener(name, cb); return () => sub.remove(); },
    }
  : {
      ttsInfo: async () => ({ available: false }), ttsVoices: async () => [], ttsLanguageStatus: async () => -2, ttsSpeak: async () => "unavailable", ttsStop: none,
      ttsSynthesize: async () => "unavailable", playFile: async () => { throw new Error("no audio engine"); }, playerPause: none, playerResume: none, playerSeek: none,
      playerSetRate: none, playerStop: none, playerStatus: async () => ({ active: false, playing: false, positionMs: 0, durationMs: 0 }),
      micStatus: async () => ({ granted: false, status: "unavailable" }), micRequest: async () => ({ granted: false, status: "unavailable" }),
      recStart: async () => { throw new Error("no audio engine"); }, recStop: async () => ({ durationMs: 0, path: null }), recStatus: async () => ({ recording: false, elapsedMs: 0 }),
      on: () => () => {},
    };

export const hasEngine = mod !== null;

// ---- files on this device. Recordings never leave the app's private document folder.
export const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
export const recordingsDir = () => new Directory(Paths.document, "recordings");
export const recordingPath = (fileName: string) => toPath(new File(recordingsDir(), fileName).uri);
export function removeRecordingFile(fileName: string): void {
  const f = new File(recordingsDir(), fileName);
  if (f.exists) f.delete();
}
export const audioCacheDir = () => new Directory(Paths.cache, "audio-clips");
