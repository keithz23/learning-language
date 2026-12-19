// Reading approved learning packs (learning.sqlite). Packs are untrusted input: the manifest is parsed strictly,
// the database is checked against it, and only evidence classes that may be shown as fact are ever exposed.
// Building and the full schema comparison live in the ETL (etl/learning.py); this is the app-side gate.
import type { SQLiteDatabase } from "expo-sqlite";
import { isSafeName } from "./logic.ts";
import { resolveRef } from "./contentDb.ts";

export const LEARNING_SCHEMA_VERSION = 1;
export const MAX_LEARNING_DB_BYTES = 64 * 1024 * 1024;
export const SHOWN_EVIDENCE = ["source", "mapped", "reviewed"] as const; // 'inferred' is never shown, 'generated' does not exist
const TABLES = ["lesson", "lesson_item", "lp_meta", "source_record", "source_release", "topic", "topic_member"];
const KEYS = ["artifacts", "dictionaryPack", "fixture", "formatVersion", "locales", "packId", "packKind", "packVersion", "redistributable", "schemaVersion", "sourceReleases"];

export class LearningPackError extends Error {}
export type LearningManifest = {
  packId: string; packVersion: string; fixture: boolean; redistributable: boolean; locales: string[];
  dictionaryPack: { packId: string; minPackVersion: string };
  artifact: { path: string; sha256: string; bytes: number };
};

export function parseLearningManifest(text: string): LearningManifest {
  let m: any;
  try { m = JSON.parse(text); } catch { throw new LearningPackError("manifest is not valid JSON"); }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new LearningPackError("manifest is not an object");
  const keys = Object.keys(m).sort();
  if (keys.join() !== KEYS.join()) throw new LearningPackError(`manifest keys are ${keys.join(",")}`);
  if (m.packKind !== "learning") throw new LearningPackError("not a learning pack");
  if (m.formatVersion !== 1 || m.schemaVersion !== LEARNING_SCHEMA_VERSION) throw new LearningPackError("unsupported pack version");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion)) throw new LearningPackError("unsafe pack id or version");
  if (typeof m.fixture !== "boolean" || typeof m.redistributable !== "boolean") throw new LearningPackError("fixture/redistributable must be booleans");
  if (!Array.isArray(m.locales) || !m.locales.every((x: unknown) => typeof x === "string")) throw new LearningPackError("bad locales");
  const d = m.dictionaryPack;
  if (!d || typeof d.packId !== "string" || typeof d.minPackVersion !== "string") throw new LearningPackError("bad dictionaryPack");
  const a = m.artifacts;
  if (!Array.isArray(a) || a.length !== 1 || a[0]?.path !== "learning.sqlite" || !/^[0-9a-f]{64}$/.test(a[0]?.sha256 ?? "") || !Number.isInteger(a[0]?.bytes) || a[0].bytes < 0)
    throw new LearningPackError("a learning pack has exactly one artifact, learning.sqlite, with sha256 and bytes");
  if (a[0].bytes > MAX_LEARNING_DB_BYTES) throw new LearningPackError("database too large");
  return { packId: m.packId, packVersion: m.packVersion, fixture: m.fixture, redistributable: m.redistributable, locales: m.locales,
    dictionaryPack: { packId: d.packId, minPackVersion: d.minPackVersion }, artifact: a[0] };
}

/** Does the installed dictionary satisfy what the learning pack was built for? (device packs end in -device) */
export function dictionaryCompatible(m: LearningManifest, active: { packId: string; packVersion: string }): boolean {
  const base = active.packId.replace(/-device$/, "");
  if (m.dictionaryPack.packId !== active.packId && m.dictionaryPack.packId !== base) return false;
  const need = m.dictionaryPack.minPackVersion, have = active.packVersion;
  return /^\d+$/.test(need) && /^\d+$/.test(have) ? Number(have) >= Number(need) : have === need;
}

/** Runtime checks on the opened database (the ETL already did the full schema comparison before shipping). */
export async function checkLearningDb(db: SQLiteDatabase, m: LearningManifest): Promise<void> {
  if ((await db.getFirstAsync<{ integrity_check: string }>("PRAGMA integrity_check"))?.integrity_check !== "ok") throw new LearningPackError("integrity check failed");
  const t = (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map((r) => r.name);
  if (t.join() !== TABLES.join()) throw new LearningPackError(`unexpected tables: ${t.join(",")}`);
  const meta = Object.fromEntries((await db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM lp_meta")).map((r) => [r.key, r.value]));
  const want = { schema_version: String(LEARNING_SCHEMA_VERSION), pack_id: m.packId, pack_version: m.packVersion, fixture: String(m.fixture), redistributable: String(m.redistributable) };
  if (JSON.stringify(Object.entries(meta).sort()) !== JSON.stringify(Object.entries(want).sort())) throw new LearningPackError("lp_meta does not match the manifest");
  for (const table of ["topic_member", "lesson_item"]) {
    const bad = await db.getFirstAsync(`SELECT 1 AS x FROM ${table} WHERE evidence NOT IN ('source','mapped','reviewed') LIMIT 1`);
    if (bad) throw new LearningPackError(`${table} has evidence that may not be shown as fact`);
  }
}

export type PackLesson = {
  id: string; slug: string; lang: "en" | "zh"; title: string; titleZh: string | null; items: number;
  levelLabel: string | null; curated: boolean; topicSlug: string | null;
};
/** The label shown with a lesson's level. A curated level is never presented as an official scale. */
export function lessonLevelText(l: { levelLabel: string | null; curated: boolean }): string | null {
  return l.levelLabel ? (l.curated ? `Starter (curated) ${l.levelLabel}` : l.levelLabel) : null;
}
export async function listLessons(db: SQLiteDatabase, lang?: "en" | "zh"): Promise<PackLesson[]> {
  const rows = await db.getAllAsync<any>(
    `SELECT l.id, l.slug, l.language_code AS lang, l.title_en AS title, l.title_zh AS titleZh, l.level_label AS levelLabel,
            l.curation_label AS cur, t.slug AS topicSlug, COUNT(i.ord) AS items
       FROM lesson l LEFT JOIN topic t ON t.id = l.topic_id LEFT JOIN lesson_item i ON i.lesson_id = l.id AND i.evidence IN ('source','mapped','reviewed')
      ${lang ? "WHERE l.language_code = ?" : ""} GROUP BY l.id ORDER BY l.order_no, l.slug`, lang ? [lang] : []);
  return rows.filter((r: any) => r.items > 0).map((r: any) => ({ id: r.id, slug: r.slug, lang: r.lang, title: r.title, titleZh: r.titleZh, items: r.items, levelLabel: r.levelLabel, curated: r.cur === "Starter (curated)", topicSlug: r.topicSlug }));
}
export type PackItem = { lexemeRef: string; evidence: string; reviewedBy: string | null; reviewedOn: string | null };
/** Ordered lesson items whose lexeme still resolves in the dictionary. `unresolved` counts the ones skipped (never shown broken). */
export async function lessonItems(db: SQLiteDatabase, content: SQLiteDatabase, lessonId: string): Promise<{ items: (PackItem & { lexemeId: string })[]; unresolved: number }> {
  const rows = await db.getAllAsync<any>(
    `SELECT lexeme_ref AS lexemeRef, evidence, reviewed_by AS reviewedBy, reviewed_on AS reviewedOn FROM lesson_item
      WHERE lesson_id = ? AND evidence IN ('source','mapped','reviewed') ORDER BY ord`, [lessonId]);
  const items: (PackItem & { lexemeId: string })[] = [];
  let unresolved = 0;
  for (const r of rows) {
    const res = await resolveRef(content, r.lexemeRef);
    if (res.id) items.push({ ...r, lexemeId: res.id }); else unresolved++;
  }
  return { items, unresolved };
}
export const evidenceText = (i: { evidence: string; reviewedBy: string | null; reviewedOn: string | null }): string =>
  i.evidence === "reviewed" ? `Reviewed${i.reviewedBy ? ` by ${i.reviewedBy}` : ""}${i.reviewedOn ? ` on ${i.reviewedOn}` : ""}` : i.evidence === "mapped" ? "From a source topic tag" : "From the source";

/** A pack shipped inside the APK must be real and redistributable: a fixture or a user-supplied (non-redistributable) pack is refused. */
export function bundledPackProblem(m: LearningManifest): string | null {
  if (m.fixture) return "a fixture pack cannot be bundled";
  if (!m.redistributable) return "a non-redistributable pack cannot be bundled";
  return null;
}
/** First launch / app update: install the bundled version unless that or a newer version of the same pack is installed; then drop older versions of it. */
export function bundledLearningPlan(installedVersions: string[], bundledVersion: string): { install: boolean; removeOlder: string[] } {
  const newer = installedVersions.some((v) => v >= bundledVersion);
  return newer ? { install: false, removeOlder: [] } : { install: true, removeOlder: installedVersions.filter((v) => v < bundledVersion) };
}
