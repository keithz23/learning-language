// Installed grammar packs on the device: install (verified, atomic, guarded against the interrupted-install sweep), list concepts, load one lesson, find an exercise.
// A broken pack is skipped, never fatal. Platform glue; the rules are in grammarPack.ts.
import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { dedupeConcepts, GrammarManifest, GrammarPackError, parseGrammarManifest, safeList, type Concept, type ConceptSummary } from "./grammarPack.ts";
import { parseExercise, type Exercise, type ExerciseRow } from "./exerciseEngine.ts";
import { guardInstall } from "./packSweep.ts";
import { sweepInterrupted } from "./packFs.ts";
import { sha256File } from "./readingPacks";

export const grammarDir = () => new Directory(Paths.document, "grammar-packs");
const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
export type InstalledGrammar = { manifest: GrammarManifest; dir: Directory };

async function openRo(dir: Directory): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("grammar.sqlite", { useNewConnection: true }, toPath(dir.uri));
  await db.execAsync("PRAGMA query_only = ON");
  return db;
}
export function listGrammarPacks(): { packs: InstalledGrammar[]; issues: string[] } {
  const packs: InstalledGrammar[] = [], issues: string[] = [];
  const root = grammarDir();
  if (!root.exists) return { packs, issues };
  sweepInterrupted(root);
  for (const idDir of root.list()) {
    if (!(idDir instanceof Directory) || idDir.name.startsWith(".")) continue;
    for (const v of idDir.list()) {
      if (!(v instanceof Directory) || v.name.startsWith(".")) continue;
      try {
        const m = parseGrammarManifest(new File(v, "manifest.json").textSync());
        const f = new File(v, "grammar.sqlite");
        if (m.packId !== idDir.name || m.packVersion !== v.name) throw new GrammarPackError("manifest does not match its folder");
        if (!f.exists || f.size !== m.artifact.bytes) throw new GrammarPackError(`database missing or size differs from the manifest (exists=${f.exists}, size=${f.exists ? f.size : "-"}, expected ${m.artifact.bytes}, files: ${v.list().map((x) => x.name).join(",")})`);
        packs.push({ manifest: m, dir: v });
      } catch (e: any) { issues.push(`${idDir.name}/${v.name}: ${String(e?.message ?? e)}`); }
    }
  }
  return { packs, issues };
}

/** Run `fn` against each installed pack's read-only database; a damaged pack contributes nothing. */
async function eachPack<T>(fn: (db: SQLite.SQLiteDatabase, p: InstalledGrammar) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (const p of listGrammarPacks().packs) {
    let db: SQLite.SQLiteDatabase | null = null;
    try { db = await openRo(p.dir); out.push(...(await fn(db, p))); } catch { /* skip */ } finally { await db?.closeAsync().catch(() => {}); }
  }
  return out;
}

export async function listConcepts(lang?: "en" | "zh"): Promise<ConceptSummary[]> {
  const all = await eachPack(async (db, p) => {
    const rows = await db.getAllAsync<any>(
      `SELECT c.id, c.concept_key, c.slug, c.language_code, c.title, c.title_vi, c.level_label, c.curation_label, c.order_no, c.est_minutes, c.review_status,
              (SELECT COUNT(*) FROM exercise e WHERE e.concept_id = c.id) AS n FROM concept c ${lang ? "WHERE c.language_code = ?" : ""} ORDER BY c.order_no`, lang ? [lang] : []);
    const pre = await db.getAllAsync<{ concept_id: string; requires_id: string }>("SELECT concept_id, requires_id FROM prerequisite");
    return rows.map((r): ConceptSummary & { packVersion: string } => ({
      id: r.id, key: r.concept_key, slug: r.slug, lang: r.language_code, title: r.title, titleVi: r.title_vi, levelLabel: r.level_label, curationLabel: r.curation_label, order: r.order_no,
      estMinutes: r.est_minutes, reviewStatus: r.review_status, prerequisites: pre.filter((x) => x.concept_id === r.id).map((x) => x.requires_id), exercises: r.n,
      packId: p.manifest.packId, fixture: p.manifest.fixture, packVersion: p.manifest.packVersion }));
  });
  return dedupeConcepts(all).sort((a, b) => a.order - b.order || (a.slug < b.slug ? -1 : 1)) as ConceptSummary[];
}

export async function getConcept(id: string): Promise<Concept | null> {
  const found = await eachPack(async (db, p) => {
    const c = await db.getFirstAsync<any>("SELECT * FROM concept WHERE id = ?", [id]);
    if (!c) return [];
    const ex = await db.getAllAsync<any>("SELECT * FROM example WHERE concept_id = ? ORDER BY ord", [id]);
    const mi = await db.getAllAsync<any>("SELECT * FROM mistake WHERE concept_id = ? ORDER BY ord", [id]);
    const exRows = await db.getAllAsync<ExerciseRow>("SELECT id, ex_key, type, stage, prompt, prompt_vi, data_json, explanation_vi, self_assess FROM exercise WHERE concept_id = ? ORDER BY ord", [id]);
    const voc = await db.getAllAsync<any>("SELECT surface, lexeme_ref FROM concept_vocab WHERE concept_id = ? ORDER BY ord", [id]);
    const pas = await db.getAllAsync<{ passage_ref: string }>("SELECT passage_ref FROM concept_passage WHERE concept_id = ?", [id]);
    const pre = await db.getAllAsync<{ requires_id: string }>("SELECT requires_id FROM prerequisite WHERE concept_id = ?", [id]);
    const lang = c.language_code as "en" | "zh";
    const list = exRows.map((r) => parseExercise(r, lang)).filter((x): x is Exercise => x !== null);
    return [{
      id: c.id, key: c.concept_key, slug: c.slug, lang, title: c.title, titleVi: c.title_vi, levelLabel: c.level_label, curationLabel: c.curation_label, order: c.order_no, estMinutes: c.est_minutes,
      reviewStatus: c.review_status, prerequisites: pre.map((x) => x.requires_id), exercises: list.length, packId: p.manifest.packId, fixture: p.manifest.fixture, packVersion: p.manifest.packVersion,
      summaryVi: c.summary_vi, pattern: c.pattern, context: { text: c.context_text, vi: c.context_vi }, objectives: safeList<string>(c.objectives_json), rules: safeList(c.rules_json), exceptions: safeList(c.exceptions_json),
      noteLocal: c.note_local, examples: ex.map((e) => ({ text: e.text, vi: e.vi, polarity: e.polarity, noteVi: e.note_vi })), mistakes: mi.map((m) => ({ wrong: m.wrong, right: m.right, whyVi: m.why_vi, tag: m.tag })),
      exerciseList: list, vocab: voc.map((v) => ({ surface: v.surface, lexemeRef: v.lexeme_ref })), passages: pas.map((x) => x.passage_ref), generation: c.generation_method,
    } as Concept & { packVersion: string }];
  });
  return (dedupeConcepts(found as any[])[0] as Concept | undefined) ?? null;
}
/** One exercise by its stable id (for retrying a mistake). Null when the pack that held it is no longer installed. */
export async function findExercise(exerciseId: string): Promise<{ exercise: Exercise; conceptId: string; mistakes: Array<{ wrong: string; tag: string }> } | null> {
  const r = await eachPack(async (db) => {
    const row = await db.getFirstAsync<ExerciseRow & { concept_id: string; language_code: "en" | "zh" }>(
      "SELECT e.id, e.ex_key, e.type, e.stage, e.prompt, e.prompt_vi, e.data_json, e.explanation_vi, e.self_assess, e.concept_id, c.language_code FROM exercise e JOIN concept c ON c.id = e.concept_id WHERE e.id = ?", [exerciseId]);
    if (!row) return [];
    const ex = parseExercise(row, row.language_code);
    if (!ex) return [];
    const mi = await db.getAllAsync<{ wrong: string; tag: string }>("SELECT wrong, tag FROM mistake WHERE concept_id = ?", [row.concept_id]);
    return [{ exercise: ex, conceptId: row.concept_id, mistakes: mi }];
  });
  return r[0] ?? null;
}
/** Concept ids that reference a reading passage (stable id), for "grammar in this passage". */
export async function conceptsForPassage(passageRef: string): Promise<Array<{ id: string; title: string; lang: "en" | "zh" }>> {
  const all = await listConcepts();
  const hits = await eachPack(async (db) => (await db.getAllAsync<{ concept_id: string }>("SELECT concept_id FROM concept_passage WHERE passage_ref = ?", [passageRef])).map((x) => x.concept_id));
  return all.filter((c) => hits.includes(c.id)).map((c) => ({ id: c.id, title: c.title, lang: c.lang }));
}
/** Related lessons for a dictionary entry (stable lexeme id). */
export async function conceptsForLexeme(lexemeRef: string): Promise<Array<{ id: string; title: string; lang: "en" | "zh" }>> {
  const all = await listConcepts();
  const hits = await eachPack(async (db) => (await db.getAllAsync<{ concept_id: string }>("SELECT concept_id FROM concept_vocab WHERE lexeme_ref = ?", [lexemeRef])).map((x) => x.concept_id));
  return all.filter((c) => hits.includes(c.id)).map((c) => ({ id: c.id, title: c.title, lang: c.lang }));
}

async function installInner(picked: File[]): Promise<GrammarManifest> {
  const mf = picked.find((f) => f.name === "manifest.json"), dbf = picked.find((f) => f.name === "grammar.sqlite");
  if (!mf || !dbf) throw new GrammarPackError("Select both manifest.json and grammar.sqlite.");
  const mtext = await mf.text();
  const m = parseGrammarManifest(mtext);
  if ((dbf.size ?? -1) !== m.artifact.bytes) throw new GrammarPackError("grammar.sqlite size does not match the manifest.");
  const root = grammarDir();
  root.create({ intermediates: true, idempotent: true });
  const finalDir = new Directory(root, m.packId, m.packVersion);
  // A leftover with no manifest, or a manifest without its database (never a usable pack), is cleared so the install can be retried.
  if (finalDir.exists && !(new File(finalDir, "manifest.json").exists && new File(finalDir, "grammar.sqlite").exists)) finalDir.delete();
  if (finalDir.exists) throw new GrammarPackError("This grammar pack version is already installed.");
  const tmp = new Directory(root, `.tmp-${Date.now()}`);
  try {
    tmp.create({ intermediates: true, idempotent: true });
    const tdb = new File(tmp, "grammar.sqlite");
    await dbf.copy(tdb);
    if (tdb.size !== m.artifact.bytes || (await sha256File(tdb)) !== m.artifact.sha256) throw new GrammarPackError("Hash check failed: the file is damaged or was changed.");
    const probe = await openRo(tmp);
    try {
      if ((await probe.getFirstAsync<{ integrity_check: string }>("PRAGMA integrity_check"))?.integrity_check !== "ok") throw new GrammarPackError("integrity check failed");
      const meta = Object.fromEntries((await probe.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM gr_meta")).map((r) => [r.key, r.value]));
      if (meta.pack_id !== m.packId || meta.pack_version !== m.packVersion || meta.fixture !== String(m.fixture)) throw new GrammarPackError("gr_meta does not match the manifest");
      // Defence in depth: the builder refuses these in a production pack, but a pack is untrusted input.
      if (!m.fixture && (await probe.getFirstAsync("SELECT 1 AS x FROM concept WHERE review_status <> 'approved' LIMIT 1"))) throw new GrammarPackError("A production grammar pack may hold only reviewed concepts.");
      if (await probe.getFirstAsync("SELECT 1 AS x FROM concept WHERE level_scale <> 'grammar-curated' LIMIT 1")) throw new GrammarPackError("Unknown level scale.");
    } finally { await probe.closeAsync(); }
    new Directory(root, m.packId).create({ intermediates: true, idempotent: true });
    finalDir.create({ intermediates: true, idempotent: true });
    // Copied, not moved (a moved file went missing on a device before), then verified before the manifest is written: no manifest, no pack.
    const dest = new File(finalDir, "grammar.sqlite");
    await tdb.copy(dest);
    if (!dest.exists || dest.size !== m.artifact.bytes) throw new GrammarPackError("The database could not be stored on this device.");
    new File(finalDir, "manifest.json").write(mtext);
    return m;
  } catch (e) {
    if (finalDir.exists && !new File(finalDir, "manifest.json").exists) finalDir.delete();
    throw e;
  } finally { if (tmp.exists) tmp.delete(); }
}
export const installGrammarPack = (picked: File[]): Promise<GrammarManifest> => guardInstall(() => installInner(picked));
export function removeGrammarPack(packId: string, packVersion: string): void {
  const d = new Directory(grammarDir(), packId, packVersion);
  if (d.exists) d.delete();
}
