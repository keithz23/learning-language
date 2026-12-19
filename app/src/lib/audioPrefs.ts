// Listening preferences in the user database's setting table (no new store). Voice choice is per language; speed is shared.
import type { SQLiteDatabase } from "expo-sqlite";
import type { Lang } from "./reader.ts";

export type AudioPrefs = { rate: number; voice: Record<Lang, string | null>; transcript: boolean; contractions: "accept" | "strict"; acceptSimplified: boolean };
export const DEFAULT_AUDIO: AudioPrefs = { rate: 1, voice: { en: null, zh: null }, transcript: true, contractions: "accept", acceptSimplified: false };
export const SPEEDS = [0.6, 0.75, 1, 1.25, 1.5] as const;
export const speedText = (r: number) => `${r}×`;

export function parseAudioPrefs(kv: Record<string, string>): AudioPrefs {
  const r = Number(kv.audio_rate);
  return {
    rate: (SPEEDS as readonly number[]).includes(r) ? r : DEFAULT_AUDIO.rate,
    voice: { en: kv.audio_voice_en || null, zh: kv.audio_voice_zh || null },
    transcript: kv.audio_transcript === undefined ? true : kv.audio_transcript === "1",
    contractions: kv.dictation_contractions === "strict" ? "strict" : "accept",
    acceptSimplified: kv.dictation_accept_simplified === "1",
  };
}
export async function loadAudioPrefs(db: SQLiteDatabase): Promise<AudioPrefs> {
  const rows = await db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM setting WHERE key LIKE 'audio\\_%' ESCAPE '\\' OR key LIKE 'dictation\\_%' ESCAPE '\\'");
  return parseAudioPrefs(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}
export async function saveAudioPrefs(db: SQLiteDatabase, p: Partial<{ rate: number; voiceEn: string | null; voiceZh: string | null; transcript: boolean; contractions: "accept" | "strict"; acceptSimplified: boolean }>): Promise<void> {
  const kv: [string, string][] = [];
  if (p.rate !== undefined) kv.push(["audio_rate", String(p.rate)]);
  if (p.voiceEn !== undefined) kv.push(["audio_voice_en", p.voiceEn ?? ""]);
  if (p.voiceZh !== undefined) kv.push(["audio_voice_zh", p.voiceZh ?? ""]);
  if (p.transcript !== undefined) kv.push(["audio_transcript", p.transcript ? "1" : "0"]);
  if (p.contractions !== undefined) kv.push(["dictation_contractions", p.contractions]);
  if (p.acceptSimplified !== undefined) kv.push(["dictation_accept_simplified", p.acceptSimplified ? "1" : "0"]);
  for (const [k, v] of kv) await db.runAsync("INSERT INTO setting(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, v]);
}
