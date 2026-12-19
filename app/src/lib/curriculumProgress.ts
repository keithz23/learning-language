// Curriculum progress on this device. Activity state is DERIVED from history that already exists (grammar lessons, reading, listening, dictation, saved words);
// the only rows written here are the learner's explicit "done"/"skip" marks and unit assessment attempts (user schema v10). Nothing is duplicated.
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import { masteryAll } from "./grammarProgress.ts";
import { stateMap } from "./readingState.ts";
import { listeningMap } from "./listening.ts";
import { emptySignals, assessmentResult, summarizeAttempts, type Activity, type AssessmentSummary, type Signals, type UnitDetail } from "./curriculumPack.ts";

type Lang = "en" | "zh";

export async function loadSignals(db: SQLiteDatabase, lang: Lang, now = new Date()): Promise<Signals> {
  const s = emptySignals();
  const [mastery, read, listen, dict, saved, marks] = await Promise.all([
    masteryAll(db, lang, now), stateMap(db, lang), listeningMap(db, lang),
    db.getAllAsync<{ source_id: string }>("SELECT DISTINCT source_id FROM dictation_attempt WHERE language_code = ? AND source_kind = 'pack'", [lang]),
    db.getAllAsync<{ content_ref: string }>("SELECT content_ref FROM saved_word WHERE language_code = ?", [lang]),
    db.getAllAsync<{ activity_id: string; state: "done" | "skipped" }>("SELECT activity_id, state FROM curriculum_activity_state WHERE language_code = ?", [lang]),
  ]);
  for (const [id, m] of mastery) if (m.completed) s.grammarCompleted.add(id);
  for (const [k, v] of read) if (k.startsWith("pack:") && v.completedAt) s.readDone.add(k.slice(5));
  for (const [k, v] of listen) if (k.startsWith("pack:") && v.completedAt) s.listenDone.add(k.slice(5));
  for (const r of dict) s.dictated.add(r.source_id);
  for (const r of saved) s.savedLexemes.add(r.content_ref);
  for (const m of marks) s.explicit.set(m.activity_id, m.state);
  return s;
}
export async function markActivity(db: SQLiteDatabase, lang: Lang, u: Pick<UnitDetail, "id" | "key">, a: Pick<Activity, "id" | "kind">, state: "done" | "skipped", note: string | null = null, now = new Date()): Promise<void> {
  await db.runAsync(
    `INSERT INTO curriculum_activity_state(language_code, activity_id, unit_id, unit_key, kind, state, note, at_utc) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(language_code, activity_id) DO UPDATE SET state = excluded.state, note = excluded.note, at_utc = excluded.at_utc`, [lang, a.id, u.id, u.key, a.kind, state, note, now.toISOString()]);
}
/** Undo a mark (e.g. "I skipped this but want to do it"): derived state applies again. */
export async function clearMark(db: SQLiteDatabase, lang: Lang, activityId: string): Promise<void> {
  await db.runAsync("DELETE FROM curriculum_activity_state WHERE language_code = ? AND activity_id = ?", [lang, activityId]);
}
/** Mark every remaining activity of a unit as skipped ("I already know this"). Skipped is not mastered: grammar mastery and the assessment are unaffected. */
export async function skipUnit(db: SQLiteDatabase, lang: Lang, u: UnitDetail, states: Map<string, string>, now = new Date()): Promise<number> {
  let n = 0;
  for (const a of u.lessons.flatMap((l) => l.activities)) if (states.get(a.id) === "todo") { await markActivity(db, lang, u, a, "skipped", "skipped whole unit", now); n++; }
  return n;
}
export async function recordAssessment(db: SQLiteDatabase, lang: Lang, u: Pick<UnitDetail, "id" | "key">, correct: number, total: number, passPct: number, weakConcepts: string[], now = new Date()) {
  const r = assessmentResult(correct, total, passPct);
  await db.runAsync(
    `INSERT INTO curriculum_assessment_attempt(id, language_code, unit_id, unit_key, taken_at_utc, correct, total, pass_pct, passed, weak_concepts_json) VALUES(?,?,?,?,?,?,?,?,?,?)`,
    [uuid4(), lang, u.id, u.key, now.toISOString(), correct, total, passPct, r.passed ? 1 : 0, JSON.stringify(weakConcepts)]);
  return r;
}
export async function assessmentSummaries(db: SQLiteDatabase, lang: Lang): Promise<Map<string, AssessmentSummary>> {
  const rows = await db.getAllAsync<{ unit_id: string; correct: number; total: number; passed: number; taken_at_utc: string }>(
    "SELECT unit_id, correct, total, passed, taken_at_utc FROM curriculum_assessment_attempt WHERE language_code = ?", [lang]);
  const by = new Map<string, Array<{ pct: number; passed: boolean; at: string }>>();
  for (const r of rows) { const l = by.get(r.unit_id) ?? []; l.push({ pct: Math.round((r.correct / r.total) * 100), passed: !!r.passed, at: r.taken_at_utc }); by.set(r.unit_id, l); }
  return new Map([...by].map(([k, v]) => [k, summarizeAttempts(v)]));
}
/** Concept ids needing attention: grammar mastery says "needs review", or the latest assessment attempt listed it as weak. */
export async function weakConceptIds(db: SQLiteDatabase, lang: Lang, now = new Date()): Promise<Set<string>> {
  const weak = new Set<string>();
  for (const [id, m] of await masteryAll(db, lang, now)) if (m.level === "needs-review") weak.add(id);
  const last = await db.getAllAsync<{ unit_id: string; weak_concepts_json: string }>(
    `SELECT a.unit_id, a.weak_concepts_json FROM curriculum_assessment_attempt a WHERE a.language_code = ? AND a.taken_at_utc = (SELECT MAX(b.taken_at_utc) FROM curriculum_assessment_attempt b WHERE b.unit_id = a.unit_id AND b.language_code = a.language_code)`, [lang]);
  for (const r of last) { try { for (const c of JSON.parse(r.weak_concepts_json)) if (typeof c === "string") weak.add(c); } catch { /* ignore */ } }
  return weak;
}
