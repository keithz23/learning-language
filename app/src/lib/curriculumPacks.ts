// Installed curriculum packs on the device: install (shared verified strategy), list units, load one unit. A broken pack is skipped, never fatal.
// Platform glue; rules and progress logic are in curriculumPack.ts, the install/recovery strategy in packInstall.ts.
import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { CurriculumPackError, dedupeUnits, parseCurriculumManifest, safeObject, safeStrings, type Activity, type CurriculumManifest, type UnitDetail, type UnitSummary } from "./curriculumPack.ts";
import { guardInstall } from "./packSweep.ts";
import { installPackFiles, PackInstallError, removePackFolder, sweepInterrupted } from "./packFs.ts";
import { sha256File } from "./readingPacks";

export const curriculumDir = () => new Directory(Paths.document, "curriculum-packs");
const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
export type InstalledCurriculum = { manifest: CurriculumManifest; dir: Directory };

async function openRo(dir: Directory): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("curriculum.sqlite", { useNewConnection: true }, toPath(dir.uri));
  await db.execAsync("PRAGMA query_only = ON");
  return db;
}
export function listCurriculumPacks(): { packs: InstalledCurriculum[]; issues: string[] } {
  const packs: InstalledCurriculum[] = [], issues: string[] = [];
  const root = curriculumDir();
  if (!root.exists) return { packs, issues };
  sweepInterrupted(root);
  for (const idDir of root.list()) {
    if (!(idDir instanceof Directory) || idDir.name.startsWith(".")) continue;
    for (const v of idDir.list()) {
      if (!(v instanceof Directory) || v.name.startsWith(".")) continue;
      try {
        const m = parseCurriculumManifest(new File(v, "manifest.json").textSync());
        const f = new File(v, "curriculum.sqlite");
        if (m.packId !== idDir.name || m.packVersion !== v.name) throw new CurriculumPackError("manifest does not match its folder");
        if (!f.exists || f.size !== m.artifact.bytes) throw new CurriculumPackError("database missing or size differs from the manifest");
        packs.push({ manifest: m, dir: v });
      } catch (e: any) { issues.push(`${idDir.name}/${v.name}: ${String(e?.message ?? e)}`); }
    }
  }
  return { packs, issues };
}
async function eachPack<T>(fn: (db: SQLite.SQLiteDatabase, p: InstalledCurriculum) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (const p of listCurriculumPacks().packs) {
    let db: SQLite.SQLiteDatabase | null = null;
    try { db = await openRo(p.dir); out.push(...(await fn(db, p))); } catch { /* skip */ } finally { await db?.closeAsync().catch(() => {}); }
  }
  return out;
}
const SUMMARY_SQL = `SELECT u.id, u.unit_key, u.slug, u.language_code, u.title, u.title_vi, u.order_no, u.est_minutes, u.review_status, l.level_key, l.level_label, l.title_vi AS level_title_vi, l.order_no AS level_order,
  p.path_key, g.goal_key FROM unit u JOIN level l ON l.id = u.level_id JOIN path p ON p.id = l.path_id JOIN goal g ON g.id = p.goal_id`;
const toSummary = (r: any, pre: Array<{ unit_id: string; requires_id: string }>, p: InstalledCurriculum): UnitSummary & { packVersion: string } => ({
  id: r.id, key: r.unit_key, slug: r.slug, lang: r.language_code, title: r.title, titleVi: r.title_vi, order: r.order_no, estMinutes: r.est_minutes, reviewStatus: r.review_status,
  levelKey: r.level_key, levelLabel: r.level_label, levelTitleVi: r.level_title_vi, levelOrder: r.level_order, pathKey: r.path_key, goalKey: r.goal_key,
  prerequisites: pre.filter((x) => x.unit_id === r.id).map((x) => x.requires_id), packId: p.manifest.packId, packVersion: p.manifest.packVersion, fixture: p.manifest.fixture });

export async function listUnits(lang?: "en" | "zh"): Promise<UnitSummary[]> {
  const all = await eachPack(async (db, p) => {
    const rows = await db.getAllAsync<any>(`${SUMMARY_SQL} ${lang ? "WHERE u.language_code = ?" : ""} ORDER BY u.order_no`, lang ? [lang] : []);
    const pre = await db.getAllAsync<{ unit_id: string; requires_id: string }>("SELECT unit_id, requires_id FROM unit_prereq");
    return rows.map((r) => toSummary(r, pre, p));
  });
  return (dedupeUnits(all) as UnitSummary[]).sort((a, b) => a.order - b.order || (a.key < b.key ? -1 : 1));
}
export async function getUnit(id: string): Promise<UnitDetail | null> {
  const found = await eachPack(async (db, p) => {
    const r = await db.getFirstAsync<any>(`${SUMMARY_SQL} WHERE u.id = ?`, [id]);
    if (!r) return [];
    const full = await db.getFirstAsync<any>("SELECT objectives_json, criteria_json, note_local, generation_method FROM unit WHERE id = ?", [id]);
    const pre = await db.getAllAsync<{ unit_id: string; requires_id: string }>("SELECT unit_id, requires_id FROM unit_prereq WHERE unit_id = ?", [id]);
    const lessons = await db.getAllAsync<any>("SELECT id, lesson_key, title, title_vi, ord FROM lesson WHERE unit_id = ? ORDER BY ord", [id]);
    const acts = await db.getAllAsync<any>("SELECT a.* FROM activity a JOIN lesson l ON l.id = a.lesson_id WHERE l.unit_id = ? ORDER BY l.ord, a.ord", [id]);
    const words = await db.getAllAsync<any>("SELECT w.activity_id, w.surface, w.lexeme_ref FROM activity_word w JOIN activity a ON a.id = w.activity_id JOIN lesson l ON l.id = a.lesson_id WHERE l.unit_id = ? ORDER BY w.ord", [id]);
    const asm = await db.getFirstAsync<{ pass_pct: number }>("SELECT pass_pct FROM assessment WHERE unit_id = ?", [id]);
    const items = await db.getAllAsync<any>("SELECT ord, kind, exercise_id, concept_id, prompt_vi FROM assessment_item WHERE unit_id = ? ORDER BY ord", [id]);
    const activity = (a: any): Activity => ({ id: a.id, lessonId: a.lesson_id, key: a.act_key, ord: a.ord, kind: a.kind, titleVi: a.title_vi, estMinutes: a.est_minutes, refId: a.ref_id,
      payload: safeObject(a.payload_json), words: words.filter((w) => w.activity_id === a.id).map((w) => ({ surface: w.surface, lexemeRef: w.lexeme_ref })) });
    return [{
      ...toSummary(r, pre, p), objectives: safeStrings(full.objectives_json), criteria: safeStrings(full.criteria_json), noteLocal: full.note_local, generation: full.generation_method,
      lessons: lessons.map((l) => ({ id: l.id, key: l.lesson_key, title: l.title, titleVi: l.title_vi, ord: l.ord, activities: acts.filter((a) => a.lesson_id === l.id).map(activity) })),
      assessment: { passPct: asm?.pass_pct ?? 70, items: items.map((i) => ({ ord: i.ord, kind: i.kind, exerciseId: i.exercise_id, conceptId: i.concept_id, promptVi: i.prompt_vi })) },
    } as UnitDetail & { packVersion: string }];
  });
  return (dedupeUnits(found as any[])[0] as UnitDetail | undefined) ?? null;
}

async function installInner(picked: File[], replace: boolean): Promise<CurriculumManifest> {
  const mf = picked.find((f) => f.name === "manifest.json"), dbf = picked.find((f) => f.name === "curriculum.sqlite");
  if (!mf || !dbf) throw new CurriculumPackError("Select both manifest.json and curriculum.sqlite.");
  const mtext = await mf.text();
  const m = parseCurriculumManifest(mtext);
  if ((dbf.size ?? -1) !== m.artifact.bytes) throw new CurriculumPackError("curriculum.sqlite size does not match the manifest.");
  const root = curriculumDir();
  root.create({ intermediates: true, idempotent: true });
  try {
    await installPackFiles({ root, packId: m.packId, packVersion: m.packVersion, manifestText: mtext, replace, files: [{ name: "curriculum.sqlite", picked: dbf, bytes: m.artifact.bytes, sha256: m.artifact.sha256 }],
      verify: async (dir) => {
        const probe = await openRo(dir);
        try {
          if ((await probe.getFirstAsync<{ integrity_check: string }>("PRAGMA integrity_check"))?.integrity_check !== "ok") throw new CurriculumPackError("integrity check failed");
          const meta = Object.fromEntries((await probe.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM cu_meta")).map((r) => [r.key, r.value]));
          if (meta.pack_id !== m.packId || meta.pack_version !== m.packVersion || meta.fixture !== String(m.fixture)) throw new CurriculumPackError("cu_meta does not match the manifest");
          // Defence in depth: the builder refuses these in a production pack, but a pack is untrusted input.
          if (!m.fixture && (await probe.getFirstAsync("SELECT 1 AS x FROM unit WHERE review_status <> 'approved' LIMIT 1"))) throw new CurriculumPackError("A production curriculum pack may hold only reviewed units.");
          if (await probe.getFirstAsync("SELECT 1 AS x FROM level WHERE level_scale <> 'curriculum-curated' LIMIT 1")) throw new CurriculumPackError("Unknown level scale.");
        } finally { await probe.closeAsync(); }
      } });
  } catch (e) { if (e instanceof PackInstallError) throw new CurriculumPackError(e.message); throw e; }
  return m;
}
export const installCurriculumPack = (picked: File[], replace = false): Promise<CurriculumManifest> => guardInstall(() => installInner(picked, replace));
export const removeCurriculumPack = (packId: string, packVersion: string): void => { removePackFolder(curriculumDir(), packId, packVersion); };
export { sha256File };
