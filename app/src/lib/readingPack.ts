// Reading packs (reading.sqlite): approved reading passages with sentences, vocabulary references and comprehension questions.
// Same trust model as learning packs: the manifest is parsed strictly, the database is checked against it, and nothing
// from a pack is executed. Building and the full schema comparison live in the ETL (etl/reading.py); this is the app-side gate.
import type { SQLiteDatabase } from "expo-sqlite";
import { isSafeName } from "./logic.ts";

export const READING_SCHEMA_VERSION = 1;
export const MAX_READING_DB_BYTES = 64 * 1024 * 1024;
export const CURATED_SCALE = "reading-curated";
export const CURATED_TEXT = "Reading (curated)";
const TABLES = ["choice", "passage", "passage_vocab", "question", "rd_meta", "sentence", "source_record", "source_release", "topic"];
const KEYS = ["artifacts", "dictionaryPack", "fixture", "formatVersion", "locales", "packId", "packKind", "packVersion", "redistributable", "schemaVersion", "sourceReleases"];

export class ReadingPackError extends Error {}
export type ReadingManifest = {
  packId: string; packVersion: string; fixture: boolean; redistributable: boolean; locales: string[];
  dictionaryPack: { packId: string; minPackVersion: string };
  artifact: { path: string; sha256: string; bytes: number };
};

export function parseReadingManifest(text: string): ReadingManifest {
  let m: any;
  try { m = JSON.parse(text); } catch { throw new ReadingPackError("manifest is not valid JSON"); }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new ReadingPackError("manifest is not an object");
  const keys = Object.keys(m).sort();
  if (keys.join() !== KEYS.join()) throw new ReadingPackError(`manifest keys are ${keys.join(",")}`);
  if (m.packKind !== "reading") throw new ReadingPackError("not a reading pack");
  if (m.formatVersion !== 1 || m.schemaVersion !== READING_SCHEMA_VERSION) throw new ReadingPackError("unsupported pack version");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion)) throw new ReadingPackError("unsafe pack id or version");
  if (typeof m.fixture !== "boolean" || typeof m.redistributable !== "boolean") throw new ReadingPackError("fixture/redistributable must be booleans");
  if (!Array.isArray(m.locales) || !m.locales.every((x: unknown) => typeof x === "string")) throw new ReadingPackError("bad locales");
  const d = m.dictionaryPack;
  if (!d || typeof d.packId !== "string" || typeof d.minPackVersion !== "string") throw new ReadingPackError("bad dictionaryPack");
  const a = m.artifacts;
  if (!Array.isArray(a) || a.length !== 1 || a[0]?.path !== "reading.sqlite" || !/^[0-9a-f]{64}$/.test(a[0]?.sha256 ?? "") || !Number.isInteger(a[0]?.bytes) || a[0].bytes < 0)
    throw new ReadingPackError("a reading pack has exactly one artifact, reading.sqlite, with sha256 and bytes");
  if (a[0].bytes > MAX_READING_DB_BYTES) throw new ReadingPackError("database too large");
  return { packId: m.packId, packVersion: m.packVersion, fixture: m.fixture, redistributable: m.redistributable, locales: m.locales,
    dictionaryPack: { packId: d.packId, minPackVersion: d.minPackVersion }, artifact: a[0] };
}

/** Runtime checks on the opened database (the ETL already did the full schema comparison before shipping). */
export async function checkReadingDb(db: SQLiteDatabase, m: ReadingManifest): Promise<void> {
  if ((await db.getFirstAsync<{ integrity_check: string }>("PRAGMA integrity_check"))?.integrity_check !== "ok") throw new ReadingPackError("integrity check failed");
  const t = (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((r) => r.name);
  if (t.join() !== TABLES.join()) throw new ReadingPackError(`unexpected tables: ${t.join(",")}`);
  const meta = Object.fromEntries((await db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM rd_meta")).map((r) => [r.key, r.value]));
  const want = { schema_version: String(READING_SCHEMA_VERSION), pack_id: m.packId, pack_version: m.packVersion, fixture: String(m.fixture), redistributable: String(m.redistributable) };
  if (JSON.stringify(Object.entries(meta).sort()) !== JSON.stringify(Object.entries(want).sort())) throw new ReadingPackError("rd_meta does not match the manifest");
  // Defence in depth: the schema already refuses these, but a pack is untrusted input.
  if (await db.getFirstAsync("SELECT 1 AS x FROM passage WHERE review_status <> 'approved' LIMIT 1")) throw new ReadingPackError("pack contains content that is not approved");
  if (await db.getFirstAsync("SELECT 1 AS x FROM passage_vocab WHERE evidence NOT IN ('source','mapped','reviewed') LIMIT 1")) throw new ReadingPackError("vocabulary evidence may not be shown as fact");
  if (await db.getFirstAsync("SELECT 1 AS x FROM question WHERE evidence NOT IN ('source','reviewed') LIMIT 1")) throw new ReadingPackError("question evidence may not be shown as fact");
}

export type Lang = "en" | "zh";
export type PackPassage = {
  id: string; slug: string; lang: Lang; title: string; titleAlt: string | null; summary: string | null;
  topicSlug: string | null; topicTitle: string | null; levelLabel: string | null; levelScale: string | null; curated: boolean;
  unitKind: "word" | "char"; unitCount: number; estMinutes: number; reviewedBy: string; reviewedOn: string;
  packId: string; packVersion: string;
};
/** The label shown with a passage's level. A curated level is never presented as an official scale. */
export function passageLevelText(p: { levelLabel: string | null; levelScale: string | null }): string | null {
  if (!p.levelLabel) return null;
  return p.levelScale === CURATED_SCALE ? `${CURATED_TEXT} ${p.levelLabel}` : `${p.levelScale} ${p.levelLabel}`;
}
/** "about 3 min" / "about 1 min": an estimate for a learner, never a measurement. */
export const readingTimeText = (minutes: number): string => `about ${minutes} min`;
export const lengthText = (p: { unitKind: "word" | "char"; unitCount: number }): string => `${p.unitCount.toLocaleString("en-US")} ${p.unitKind === "word" ? "words" : "characters"}`;

export async function listPassages(db: SQLiteDatabase, m: { packId: string; packVersion: string }, lang?: Lang): Promise<PackPassage[]> {
  const rows = await db.getAllAsync<any>(
    `SELECT p.id, p.slug, p.language_code AS lang, p.title, p.title_alt AS titleAlt, p.summary, t.slug AS topicSlug, t.title_en AS topicTitle,
            p.level_label AS levelLabel, p.level_scale AS levelScale, p.unit_kind AS unitKind, p.unit_count AS unitCount, p.est_minutes AS estMinutes,
            p.reviewed_by AS reviewedBy, p.reviewed_on AS reviewedOn
       FROM passage p LEFT JOIN topic t ON t.id = p.topic_id
      WHERE p.review_status = 'approved' ${lang ? "AND p.language_code = ?" : ""} ORDER BY p.order_no, p.slug`, lang ? [lang] : []);
  return rows.map((r: any) => ({ ...r, curated: r.levelScale === CURATED_SCALE, packId: m.packId, packVersion: m.packVersion }));
}

export type PassageSentence = { ord: number; para: number; text: string; translation: { text: string; lang: string; evidence: string } | null };
/** The passage as paragraphs of sentences (paragraph order and sentence order as stored). */
export async function passageParagraphs(db: SQLiteDatabase, passageId: string): Promise<PassageSentence[][]> {
  const rows = await db.getAllAsync<any>(
    `SELECT ord, para_no AS para, text, translation_text AS tt, translation_lang AS tl, translation_evidence AS te FROM sentence WHERE passage_id = ? ORDER BY ord`, [passageId]);
  const out: PassageSentence[][] = [];
  for (const r of rows) {
    (out[r.para] ??= []).push({ ord: r.ord, para: r.para, text: r.text, translation: r.tt ? { text: r.tt, lang: r.tl, evidence: r.te } : null });
  }
  return out.filter(Boolean);
}

export type PassageVocab = { sentenceOrd: number; surface: string; lexemeRef: string; senseRef: string | null; evidence: string };
export const passageVocab = (db: SQLiteDatabase, passageId: string) =>
  db.getAllAsync<PassageVocab>(`SELECT sentence_ord AS sentenceOrd, surface, lexeme_ref AS lexemeRef, sense_ref AS senseRef, evidence FROM passage_vocab WHERE passage_id = ? ORDER BY sentence_ord, ord`, [passageId]);

export type QuestionKind = "mcq" | "tf" | "vocab" | "cloze";
export type ReadingQuestion = {
  ord: number; kind: QuestionKind; prompt: string; explanation: string; sentenceOrd: number | null; lexemeRef: string | null;
  choices: { text: string; correct: boolean }[];
};
export async function passageQuestions(db: SQLiteDatabase, passageId: string): Promise<ReadingQuestion[]> {
  const qs = await db.getAllAsync<any>(`SELECT ord, kind, prompt, explanation, sentence_ord AS sentenceOrd, lexeme_ref AS lexemeRef FROM question WHERE passage_id = ? ORDER BY ord`, [passageId]);
  const cs = await db.getAllAsync<any>(`SELECT q_ord AS q, text, is_correct AS c FROM choice WHERE passage_id = ? ORDER BY q_ord, ord`, [passageId]);
  return qs.map((q: any) => ({ ...q, choices: cs.filter((c: any) => c.q === q.ord).map((c: any) => ({ text: c.text, correct: c.c === 1 })) }));
}

export type PassageSource = { license: string; attribution: string; url: string | null; sourceKey: string; locator: string | null };
export async function passageSource(db: SQLiteDatabase, passageId: string): Promise<PassageSource | null> {
  return db.getFirstAsync<PassageSource>(
    `SELECT r.license, r.attribution, r.source_url AS url, s.source_key AS sourceKey, s.locator FROM passage p
       JOIN source_record s ON s.id = p.source_record_id JOIN source_release r ON r.id = s.release_id WHERE p.id = ?`, [passageId]);
}
