// Audio packs (audio.sqlite): recorded or generated clips that belong to reading passages. App-side gate, same trust model as the reading
// pack: strict manifest, size/hash check at install, clip hash check at playback. The pack builder (etl/audio.py) does the full validation.
// Sentence-level sync only: a clip belongs to one sentence (its own file). A passage-level clip (sentence_ord NULL) is listed but is not
// used for sentence playback, because it carries no verified sentence boundaries and none are invented.
import { isSafeName } from "./logic.ts";

export const AUDIO_SCHEMA_VERSION = 1;
export const MAX_AUDIO_DB_BYTES = 256 * 1024 * 1024;
const KEYS = ["artifacts", "fixture", "formatVersion", "locales", "packId", "packKind", "packVersion", "readingPack", "redistributable", "schemaVersion"];
export const LOCALES = ["en-US", "en-GB", "zh-TW"] as const;
export type AudioLocale = (typeof LOCALES)[number];
export class AudioPackError extends Error {}
export type AudioManifest = {
  packId: string; packVersion: string; fixture: boolean; redistributable: boolean; locales: string[];
  readingPack: { packId: string; minPackVersion: string }; artifact: { path: string; sha256: string; bytes: number };
};

export function parseAudioManifest(text: string): AudioManifest {
  let m: any;
  try { m = JSON.parse(text); } catch { throw new AudioPackError("manifest is not valid JSON"); }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new AudioPackError("manifest is not an object");
  const keys = Object.keys(m).sort();
  if (keys.join() !== KEYS.join()) throw new AudioPackError(`manifest keys are ${keys.join(",")}`);
  if (m.packKind !== "audio") throw new AudioPackError("not an audio pack");
  if (m.formatVersion !== 1 || m.schemaVersion !== AUDIO_SCHEMA_VERSION) throw new AudioPackError("unsupported pack version");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion)) throw new AudioPackError("unsafe pack id or version");
  if (typeof m.fixture !== "boolean" || typeof m.redistributable !== "boolean") throw new AudioPackError("fixture/redistributable must be booleans");
  if (!Array.isArray(m.locales) || !m.locales.every((x: unknown) => (LOCALES as readonly unknown[]).includes(x))) throw new AudioPackError("unsupported locale (en-US, en-GB, zh-TW only)");
  const r = m.readingPack;
  if (!r || typeof r.packId !== "string" || typeof r.minPackVersion !== "string") throw new AudioPackError("bad readingPack");
  const a = m.artifacts;
  if (!Array.isArray(a) || a.length !== 1 || a[0]?.path !== "audio.sqlite" || !/^[0-9a-f]{64}$/.test(a[0]?.sha256 ?? "") || !Number.isInteger(a[0]?.bytes) || a[0].bytes <= 0)
    throw new AudioPackError("an audio pack has exactly one artifact, audio.sqlite, with sha256 and bytes");
  if (a[0].bytes > MAX_AUDIO_DB_BYTES) throw new AudioPackError("database too large");
  return { packId: m.packId, packVersion: m.packVersion, fixture: m.fixture, redistributable: m.redistributable, locales: m.locales, readingPack: { packId: r.packId, minPackVersion: r.minPackVersion }, artifact: a[0] };
}

export type ClipRow = { id: string; sentenceOrd: number | null; locale: string; format: string; durationMs: number; startMs: number | null; endMs: number | null;
  sha256: string; bytes: number; origin: "recorded" | "tts-generated"; reviewStatus: "approved" | "preview"; voice: string | null; license: string };
export type Availability = "full" | "partial" | "none";

/** Which clip plays each sentence: the first locale in `prefer` that has one. Passage-level clips are never used here. */
export function chooseClips(rows: ClipRow[], sentences: number, prefer: string[]): { clips: Array<ClipRow | null>; availability: Availability } {
  const clips: Array<ClipRow | null> = [];
  for (let i = 0; i < sentences; i++) {
    let hit: ClipRow | null = null;
    for (const loc of prefer) { hit = rows.find((r) => r.sentenceOrd === i && r.locale === loc) ?? null; if (hit) break; }
    clips.push(hit);
  }
  const n = clips.filter(Boolean).length;
  return { clips, availability: n === 0 ? "none" : n === sentences ? "full" : "partial" };
}
/** Honest label for where the audio came from, shown next to the player. Generated or unreviewed audio is always called that. */
export function provenanceText(rows: Array<Pick<ClipRow, "origin" | "reviewStatus" | "voice">>): string {
  if (!rows.length) return "";
  if (rows.some((r) => r.origin === "tts-generated")) return "PREVIEW audio: machine-generated and not reviewed by a person. For testing only.";
  if (rows.some((r) => r.reviewStatus !== "approved")) return "Audio not yet reviewed by a person.";
  return "Recorded audio, reviewed by a person.";
}
export const LOCALE_PREFERENCE: Record<"en" | "zh", string[]> = { en: ["en-US", "en-GB"], zh: ["zh-TW"] };
