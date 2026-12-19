// Grammar progress, attempts and review scheduling on user.sqlite (Phase 10 slices D/E). Pure rules live in grammarMastery.ts.
// One attempt table (exercise_attempt) serves grammar exercises and reading-comprehension questions; the mistake notebook reads it.
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import { type Evidence, type Mastery, emptyEvidence, GRAMMAR_SCHEDULER, masteryOf, ratingFor, rate, repeatedUnresolved, stabilityOf, type Rating } from "./grammarMastery.ts";
import type { Outcome } from "./exerciseEngine.ts";

export type Lang = "en" | "zh";
export type AttemptInput = {
  kind: "grammar" | "reading"; sourceId: string; key: string; lang: Lang; conceptId?: string | null; type: string; prompt: string; outcome: Outcome; lexemeRef?: string | null;
};
/** Record one answered exercise. The prompt and expected answers are snapshotted so history survives pack removal. */
export async function recordAttempt(db: SQLiteDatabase, a: AttemptInput, now = new Date()): Promise<void> {
  await db.runAsync(
    `INSERT INTO exercise_attempt(id, source_kind, source_id, exercise_key, language_code, concept_id, ex_type, prompt, expected_json, given, correct, graded, category, explanation, lexeme_ref, at_utc)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [uuid4(), a.kind, a.sourceId, a.key, a.lang, a.conceptId ?? null, a.type, a.prompt, JSON.stringify(a.outcome.expected), a.outcome.given, a.outcome.correct ? 1 : 0, a.outcome.graded,
     a.outcome.category, a.outcome.explanationVi, a.lexemeRef ?? null, now.toISOString()]);
}

type StateRow = { concept_id: string; opened_at_utc: string | null; completed_at_utc: string | null; last_practiced_at_utc: string | null; due_at_utc: string | null; state_json: string | null; reviews: number };
const d = (s: string | null) => (s ? new Date(s) : null);

export async function openLesson(db: SQLiteDatabase, lang: Lang, conceptId: string, conceptKey: string, now = new Date()): Promise<void> {
  await db.runAsync(
    `INSERT INTO grammar_state(language_code, concept_id, concept_key, opened_at_utc) VALUES (?,?,?,?)
     ON CONFLICT(language_code, concept_id) DO UPDATE SET opened_at_utc = COALESCE(grammar_state.opened_at_utc, excluded.opened_at_utc)`, [lang, conceptId, conceptKey, now.toISOString()]);
}

export type PracticeResult = { rating: Rating | null; due: Date | null; rescheduled: boolean };
/**
 * Finish a practice set for a concept. `answers` are the outcomes of that set. Self-assessed answers are ignored for scheduling.
 * `lesson` marks the lesson itself as completed (never mastery). A set practised before the concept is due is extra practice: no reschedule.
 */
export async function finishPractice(db: SQLiteDatabase, o: { lang: Lang; conceptId: string; conceptKey: string; answers: Array<{ correct: boolean; graded: "auto" | "self" }>; lesson?: boolean; now?: Date }): Promise<PracticeResult> {
  const now = o.now ?? new Date();
  const auto = o.answers.filter((a) => a.graded === "auto");
  const rating = ratingFor(auto.filter((a) => a.correct).length, auto.length);
  const st = await db.getFirstAsync<StateRow>("SELECT * FROM grammar_state WHERE language_code = ? AND concept_id = ?", [o.lang, o.conceptId]);
  let due: Date | null = d(st?.due_at_utc ?? null), stateJson = st?.state_json ?? null, rescheduled = false;
  const dueNow = !stateJson || !due || due.getTime() <= now.getTime();
  await db.execAsync("BEGIN IMMEDIATE");
  try {
    if (rating && dueNow) {
      const next = rate(stateJson, rating, now);
      await db.runAsync(
        `INSERT INTO grammar_review_log(id, language_code, concept_id, reviewed_at_utc, rating, correct, total, scheduler_version, previous_state_json, next_state_json) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [uuid4(), o.lang, o.conceptId, now.toISOString(), rating, auto.filter((a) => a.correct).length, auto.length, GRAMMAR_SCHEDULER, next.previousJson, next.stateJson]);
      stateJson = next.stateJson; due = next.due; rescheduled = true;
    }
    await db.runAsync(
      `INSERT INTO grammar_state(language_code, concept_id, concept_key, opened_at_utc, completed_at_utc, last_practiced_at_utc, due_at_utc, scheduler_version, state_json, reviews)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(language_code, concept_id) DO UPDATE SET
         opened_at_utc = COALESCE(grammar_state.opened_at_utc, excluded.opened_at_utc),
         completed_at_utc = COALESCE(grammar_state.completed_at_utc, excluded.completed_at_utc),
         last_practiced_at_utc = excluded.last_practiced_at_utc,
         due_at_utc = COALESCE(excluded.due_at_utc, grammar_state.due_at_utc),
         scheduler_version = COALESCE(excluded.scheduler_version, grammar_state.scheduler_version),
         state_json = COALESCE(excluded.state_json, grammar_state.state_json),
         reviews = grammar_state.reviews + ?`,
      [o.lang, o.conceptId, o.conceptKey, now.toISOString(), o.lesson ? now.toISOString() : null, now.toISOString(), rescheduled ? due!.toISOString() : null,
       rescheduled ? GRAMMAR_SCHEDULER : null, rescheduled ? stateJson : null, rescheduled ? 1 : 0, rescheduled ? 1 : 0]);
    await db.execAsync("COMMIT");
  } catch (e) { await db.execAsync("ROLLBACK"); throw e; }
  return { rating, due, rescheduled };
}

export async function evidenceAll(db: SQLiteDatabase, lang: Lang): Promise<Map<string, Evidence>> {
  const out = new Map<string, Evidence>();
  const get = (id: string) => out.get(id) ?? out.set(id, emptyEvidence()).get(id)!;
  for (const r of await db.getAllAsync<StateRow>("SELECT * FROM grammar_state WHERE language_code = ?", [lang])) {
    const e = get(r.concept_id);
    e.openedAt = d(r.opened_at_utc); e.completedAt = d(r.completed_at_utc); e.lastPracticedAt = d(r.last_practiced_at_utc); e.dueAt = d(r.due_at_utc);
    e.stabilityDays = stabilityOf(r.state_json);
  }
  const rows = await db.getAllAsync<{ concept_id: string; exercise_key: string; correct: number; graded: "auto" | "self"; at_utc: string }>(
    "SELECT concept_id, exercise_key, correct, graded, at_utc FROM exercise_attempt WHERE language_code = ? AND source_kind = 'grammar' AND concept_id IS NOT NULL ORDER BY at_utc, rowid", [lang]);
  const keyed = new Map<string, Array<{ key: string; correct: boolean }>>();
  for (const r of rows) {
    get(r.concept_id).attempts.push({ at: new Date(r.at_utc), correct: r.correct === 1, graded: r.graded });
    (keyed.get(r.concept_id) ?? keyed.set(r.concept_id, []).get(r.concept_id)!).push({ key: r.exercise_key, correct: r.correct === 1 });
  }
  for (const [id, list] of keyed) get(id).unresolvedRepeats = repeatedUnresolved(list);
  return out;
}
export async function masteryAll(db: SQLiteDatabase, lang: Lang, now = new Date()): Promise<Map<string, Mastery & { dueAt: Date | null; completed: boolean }>> {
  const out = new Map<string, Mastery & { dueAt: Date | null; completed: boolean }>();
  for (const [id, ev] of await evidenceAll(db, lang)) out.set(id, { ...masteryOf(ev, now), dueAt: ev.dueAt, completed: ev.completedAt !== null });
  return out;
}
export async function masteryFor(db: SQLiteDatabase, lang: Lang, conceptId: string, now = new Date()): Promise<Mastery & { dueAt: Date | null; completed: boolean }> {
  return (await masteryAll(db, lang, now)).get(conceptId) ?? { ...masteryOf(emptyEvidence(), now), dueAt: null, completed: false };
}
/** Concepts whose scheduled review is due, soonest first. */
export async function dueConcepts(db: SQLiteDatabase, lang: Lang, now: Date, limit = 50): Promise<Array<{ conceptId: string; conceptKey: string; dueAt: Date }>> {
  const rows = await db.getAllAsync<{ concept_id: string; concept_key: string; due_at_utc: string }>(
    "SELECT concept_id, concept_key, due_at_utc FROM grammar_state WHERE language_code = ? AND due_at_utc IS NOT NULL AND due_at_utc <= ? ORDER BY due_at_utc LIMIT ?", [lang, now.toISOString(), limit]);
  return rows.map((r) => ({ conceptId: r.concept_id, conceptKey: r.concept_key, dueAt: new Date(r.due_at_utc) }));
}
/** Attempt history of one exercise (newest first), for "you answered this N times". */
export async function attemptsOf(db: SQLiteDatabase, key: string, limit = 20): Promise<Array<{ correct: boolean; given: string; category: string; at: string }>> {
  const rows = await db.getAllAsync<{ correct: number; given: string; category: string; at_utc: string }>("SELECT correct, given, category, at_utc FROM exercise_attempt WHERE exercise_key = ? ORDER BY at_utc DESC, rowid DESC LIMIT ?", [key, limit]);
  return rows.map((r) => ({ correct: r.correct === 1, given: r.given, category: r.category, at: r.at_utc }));
}
/** Forget one language's grammar practice (used by "reset progress"). Content packs are untouched. */
export async function resetGrammar(db: SQLiteDatabase, lang: Lang): Promise<void> {
  await db.runAsync("DELETE FROM grammar_review_log WHERE language_code = ?", [lang]);
  await db.runAsync("DELETE FROM grammar_state WHERE language_code = ?", [lang]);
  await db.runAsync("DELETE FROM exercise_attempt WHERE language_code = ? AND source_kind = 'grammar'", [lang]);
}

/** Time spent in grammar practice or the notebook. Shares study_session with reading, listening and flashcards (no second analytics store). */
export async function recordSession(db: SQLiteDatabase, lang: Lang, activity: "grammar" | "mistakes", startedAt: Date, seconds: number): Promise<void> {
  const sec = Math.max(0, Math.round(seconds));
  if (sec < 3) return;
  await db.runAsync("INSERT INTO study_session(id, language_code, activity, started_at_utc, duration_seconds) VALUES (?,?,?,?,?)", [uuid4(), lang, activity, startedAt.toISOString(), sec]);
}
