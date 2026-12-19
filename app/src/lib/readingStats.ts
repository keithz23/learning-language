// Reading analytics for the Home and dashboard screens. Reads the existing tables (reading_state, study_session, quiz_result,
// reading_event): there is no separate analytics store. Every figure is scoped to one language.
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import type { Lang } from "./reader.ts";

export type ReadingStats = {
  completed: number; inProgress: number; secondsRead: number; sessions: number;
  wordsLookedUp: number; wordsSaved: number; quizzes: number; accuracy: number | null; // 0..100, null before the first quiz
};
export type EventKind = "lookup" | "save" | "known";
export async function logEvent(db: SQLiteDatabase, lang: Lang, kind: EventKind, lexemeRef: string, sourceKind: "pack" | "text", sourceId: string, now = new Date()): Promise<void> {
  await db.runAsync("INSERT INTO reading_event(id, language_code, kind, lexeme_ref, source_kind, source_id, at_utc) VALUES (?,?,?,?,?,?,?)", [uuid4(), lang, kind, lexemeRef, sourceKind, sourceId, now.toISOString()]);
}
/** `since` limits the time-based figures (reading time, discovered, saved, quizzes); finished/in-progress counts are totals. */
export async function readingStats(db: SQLiteDatabase, lang: Lang, since: Date | null = null): Promise<ReadingStats> {
  const s = since ? since.toISOString() : "";
  const one = async (sql: string, p: any[]) => ((await db.getFirstAsync<any>(sql, p)) ?? {}) as any;
  const st = await one("SELECT SUM(completed_at_utc IS NOT NULL) AS done, SUM(completed_at_utc IS NULL AND position > 0) AS open FROM reading_state WHERE language_code = ?", [lang]);
  const ses = await one("SELECT COALESCE(SUM(duration_seconds),0) AS secs, COUNT(*) AS n FROM study_session WHERE language_code = ? AND activity = 'reading' AND started_at_utc >= ?", [lang, s]);
  const ev = async (kind: EventKind) => (await one("SELECT COUNT(DISTINCT lexeme_ref) AS n FROM reading_event WHERE language_code = ? AND kind = ? AND at_utc >= ?", [lang, kind, s])).n ?? 0;
  const q = await one("SELECT COUNT(*) AS n, COALESCE(SUM(correct),0) AS c, COALESCE(SUM(total),0) AS t FROM quiz_result WHERE language_code = ? AND taken_at_utc >= ?", [lang, s]);
  return { completed: st.done ?? 0, inProgress: st.open ?? 0, secondsRead: ses.secs ?? 0, sessions: ses.n ?? 0, wordsLookedUp: await ev("lookup"), wordsSaved: await ev("save"),
    quizzes: q.n ?? 0, accuracy: q.t > 0 ? Math.round((q.c / q.t) * 100) : null };
}
export const minutesText = (secs: number): string => (secs < 60 ? (secs > 0 ? "under 1 min" : "0 min") : `${Math.round(secs / 60)} min`);
