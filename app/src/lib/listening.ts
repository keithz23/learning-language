// Listening progress, history and time in user.sqlite. Mirrors reading_state so the reading library logic is reused as is (a listening
// state is mapped onto a ReadState): `position` is the index of the sentence last reached. Time goes to study_session (activity
// 'listening'), word lookups made while listening to reading_event: no second analytics store. Every row carries its language.
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import type { Lang } from "./reader.ts";
import { EMPTY_STATE, type ReadState } from "./library.ts";

export type Kind = "pack" | "text";
const toState = (r: any): ReadState => ({ position: r.position, total: r.total, bookmarked: false, completedAt: r.completedAt, lastReadAt: r.lastPlayedAt, secondsRead: r.seconds });
const COLS = "position, total, completed_at_utc AS completedAt, last_played_at_utc AS lastPlayedAt, seconds_listened AS seconds";

export async function getListening(db: SQLiteDatabase, kind: Kind, id: string): Promise<ReadState> {
  const r = await db.getFirstAsync<any>(`SELECT ${COLS} FROM listening_state WHERE source_kind = ? AND source_id = ?`, [kind, id]);
  return r ? toState(r) : EMPTY_STATE;
}
export async function listeningMap(db: SQLiteDatabase, lang: Lang): Promise<Map<string, ReadState>> {
  const rows = await db.getAllAsync<any>(`SELECT source_kind AS k, source_id AS id, ${COLS} FROM listening_state WHERE language_code = ?`, [lang]);
  return new Map(rows.map((r: any) => [`${r.k}:${r.id}`, toState(r)]));
}

/** Save the sentence reached. Reaching the end (position == total) marks the item finished once; going back never un-finishes it. */
export async function saveListeningPosition(db: SQLiteDatabase, kind: Kind, id: string, lang: Lang, position: number, total: number, now = new Date()): Promise<void> {
  const pos = Math.max(0, Math.min(Math.floor(position), Math.max(total, 0)));
  const done = total > 0 && pos >= total ? now.toISOString() : null;
  await db.runAsync(
    `INSERT INTO listening_state(source_kind, source_id, language_code, position, total, completed_at_utc, last_played_at_utc) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(source_kind, source_id) DO UPDATE SET position = excluded.position, total = excluded.total,
       completed_at_utc = COALESCE(listening_state.completed_at_utc, excluded.completed_at_utc), last_played_at_utc = excluded.last_played_at_utc`,
    [kind, id, lang, pos, total, done, now.toISOString()]);
}
/** Count one play of the item (pressing play from the start or a sentence). */
export async function countPlay(db: SQLiteDatabase, kind: Kind, id: string, lang: Lang, total: number, now = new Date()): Promise<void> {
  await db.runAsync(
    `INSERT INTO listening_state(source_kind, source_id, language_code, total, last_played_at_utc, plays) VALUES (?,?,?,?,?,1)
     ON CONFLICT(source_kind, source_id) DO UPDATE SET plays = plays + 1, last_played_at_utc = excluded.last_played_at_utc`, [kind, id, lang, total, now.toISOString()]);
}
export async function recordActivity(db: SQLiteDatabase, activity: "listening" | "dictation" | "shadowing", lang: Lang, startedAt: Date, seconds: number, kind?: Kind, id?: string): Promise<void> {
  const s = Math.max(0, Math.round(seconds));
  if (s < 3) return;
  await db.runAsync("INSERT INTO study_session(id, language_code, activity, started_at_utc, duration_seconds) VALUES (?,?,?,?,?)", [uuid4(), lang, activity, startedAt.toISOString(), s]);
  if (activity === "listening" && kind && id) await db.runAsync("UPDATE listening_state SET seconds_listened = seconds_listened + ? WHERE source_kind = ? AND source_id = ?", [s, kind, id]);
}
/** Remove everything listening-related for one text (progress, dictation attempts, its recordings and their files). Used when the text is deleted. */
export async function forgetListening(db: SQLiteDatabase, kind: Kind, id: string, removeFile: (fileName: string) => void = () => {}): Promise<void> {
  const recs = await db.getAllAsync<{ id: string }>("SELECT id FROM shadow_recording WHERE source_kind = ? AND source_id = ?", [kind, id]);
  for (const r of recs) await deleteRecording(db, r.id, removeFile);
  await db.runAsync("DELETE FROM dictation_attempt WHERE source_kind = ? AND source_id = ?", [kind, id]);
  await db.runAsync("DELETE FROM listening_state WHERE source_kind = ? AND source_id = ?", [kind, id]);
}

// ---------------------------------------------------------------- dictation attempts
export type AttemptRow = { id: string; sentenceOrd: number; expected: string; answer: string; accuracy: number; missing: string[]; wrong: Array<{ expected: string; answer: string }>; extra: string[]; attemptNo: number; at: string };
export async function saveAttempt(db: SQLiteDatabase, a: { kind: Kind; id: string; ord: number; lang: Lang; expected: string; answer: string; accuracy: number; missing: string[]; wrong: Array<{ expected: string; answer: string }>; extra: string[] }, now = new Date()): Promise<number> {
  const n = ((await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM dictation_attempt WHERE source_kind = ? AND source_id = ? AND sentence_ord = ?", [a.kind, a.id, a.ord]))?.n ?? 0) + 1;
  await db.runAsync(
    "INSERT INTO dictation_attempt(id, source_kind, source_id, sentence_ord, language_code, expected, answer, accuracy_pct, missing_json, wrong_json, extra_json, attempt_no, at_utc) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [uuid4(), a.kind, a.id, a.ord, a.lang, a.expected, a.answer, a.accuracy, JSON.stringify(a.missing), JSON.stringify(a.wrong), JSON.stringify(a.extra), n, now.toISOString()]);
  return n;
}
export async function attemptsFor(db: SQLiteDatabase, kind: Kind, id: string, ord?: number): Promise<AttemptRow[]> {
  const rows = await db.getAllAsync<any>(
    `SELECT id, sentence_ord, expected, answer, accuracy_pct, missing_json, wrong_json, extra_json, attempt_no, at_utc FROM dictation_attempt
     WHERE source_kind = ? AND source_id = ?${ord === undefined ? "" : " AND sentence_ord = ?"} ORDER BY at_utc, attempt_no`, ord === undefined ? [kind, id] : [kind, id, ord]);
  return rows.map((r: any) => ({ id: r.id, sentenceOrd: r.sentence_ord, expected: r.expected, answer: r.answer, accuracy: r.accuracy_pct, missing: JSON.parse(r.missing_json), wrong: JSON.parse(r.wrong_json), extra: JSON.parse(r.extra_json), attemptNo: r.attempt_no, at: r.at_utc }));
}
/** Words most often missed or written wrongly (the expected word), most frequent first. Counted from attempts, not invented. */
export async function commonErrors(db: SQLiteDatabase, lang: Lang, limit = 8): Promise<Array<{ word: string; count: number }>> {
  const rows = await db.getAllAsync<any>("SELECT missing_json, wrong_json FROM dictation_attempt WHERE language_code = ?", [lang]);
  const c = new Map<string, number>();
  for (const r of rows) {
    for (const w of JSON.parse(r.missing_json) as string[]) c.set(w, (c.get(w) ?? 0) + 1);
    for (const w of JSON.parse(r.wrong_json) as Array<{ expected: string }>) c.set(w.expected, (c.get(w.expected) ?? 0) + 1);
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([word, count]) => ({ word, count }));
}

// ---------------------------------------------------------------- shadowing recordings (metadata only; the audio is a file on this device)
export type Recording = { id: string; sentenceOrd: number; fileName: string; durationMs: number; createdAt: string };
export async function addRecording(db: SQLiteDatabase, r: { kind: Kind; id: string; ord: number; lang: Lang; fileName: string; durationMs: number }, now = new Date()): Promise<string> {
  const id = uuid4();
  await db.runAsync("INSERT INTO shadow_recording(id, source_kind, source_id, sentence_ord, language_code, file_name, duration_ms, created_at_utc) VALUES (?,?,?,?,?,?,?,?)",
    [id, r.kind, r.id, r.ord, r.lang, r.fileName, r.durationMs, now.toISOString()]);
  return id;
}
export async function recordingsFor(db: SQLiteDatabase, kind: Kind, id: string, ord: number): Promise<Recording[]> {
  const rows = await db.getAllAsync<any>("SELECT id, sentence_ord, file_name, duration_ms, created_at_utc FROM shadow_recording WHERE source_kind = ? AND source_id = ? AND sentence_ord = ? ORDER BY created_at_utc DESC", [kind, id, ord]);
  return rows.map((r: any) => ({ id: r.id, sentenceOrd: r.sentence_ord, fileName: r.file_name, durationMs: r.duration_ms, createdAt: r.created_at_utc }));
}
export async function allRecordings(db: SQLiteDatabase): Promise<Array<Recording & { lang: Lang; kind: Kind; sourceId: string }>> {
  const rows = await db.getAllAsync<any>("SELECT id, source_kind, source_id, sentence_ord, language_code, file_name, duration_ms, created_at_utc FROM shadow_recording ORDER BY created_at_utc DESC");
  return rows.map((r: any) => ({ id: r.id, sentenceOrd: r.sentence_ord, fileName: r.file_name, durationMs: r.duration_ms, createdAt: r.created_at_utc, lang: r.language_code, kind: r.source_kind, sourceId: r.source_id }));
}
/** Delete one recording: the file first (via `removeFile`), then the row. If the file cannot be removed the row is kept so it can be retried. */
export async function deleteRecording(db: SQLiteDatabase, id: string, removeFile: (fileName: string) => void): Promise<boolean> {
  const r = await db.getFirstAsync<{ file_name: string }>("SELECT file_name FROM shadow_recording WHERE id = ?", [id]);
  if (!r) return false;
  removeFile(r.file_name);
  await db.runAsync("DELETE FROM shadow_recording WHERE id = ?", [id]);
  return true;
}
export async function deleteAllRecordings(db: SQLiteDatabase, removeFile: (fileName: string) => void): Promise<number> {
  const all = await allRecordings(db);
  for (const r of all) await deleteRecording(db, r.id, removeFile);
  return all.length;
}

// ---------------------------------------------------------------- analytics (existing tables only)
export type ListeningStats = {
  completed: number; inProgress: number; secondsListened: number; sessions: number; dictations: number; dictationAccuracy: number | null;
  dictationRetries: number; shadowingSessions: number; secondsShadowing: number; recordings: number;
};
export async function listeningStats(db: SQLiteDatabase, lang: Lang, since: Date | null = null): Promise<ListeningStats> {
  const s = since ? since.toISOString() : "";
  const one = async (sql: string, p: any[]) => ((await db.getFirstAsync<any>(sql, p)) ?? {}) as any;
  const st = await one("SELECT SUM(completed_at_utc IS NOT NULL) AS done, SUM(completed_at_utc IS NULL AND position > 0) AS open FROM listening_state WHERE language_code = ?", [lang]);
  const act = (a: string) => one("SELECT COALESCE(SUM(duration_seconds),0) AS secs, COUNT(*) AS n FROM study_session WHERE language_code = ? AND activity = ? AND started_at_utc >= ?", [lang, a, s]);
  const l = await act("listening"), sh = await act("shadowing");
  const d = await one("SELECT COUNT(*) AS n, AVG(accuracy_pct) AS acc, SUM(attempt_no > 1) AS retries FROM dictation_attempt WHERE language_code = ? AND at_utc >= ?", [lang, s]);
  const rec = await one("SELECT COUNT(*) AS n FROM shadow_recording WHERE language_code = ?", [lang]);
  return { completed: st.done ?? 0, inProgress: st.open ?? 0, secondsListened: l.secs ?? 0, sessions: l.n ?? 0, dictations: d.n ?? 0, dictationAccuracy: d.n > 0 ? Math.round(d.acc) : null,
    dictationRetries: d.retries ?? 0, shadowingSessions: sh.n ?? 0, secondsShadowing: sh.secs ?? 0, recordings: rec.n ?? 0 };
}
