// Reading progress, bookmarks and reading time in user.sqlite (reading_state, study_session). Every row carries its language.
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import type { Lang } from "./reader.ts";
import { EMPTY_STATE, type ReadState } from "./library.ts";

export type Kind = "pack" | "text";
const rowToState = (r: any): ReadState => ({ position: r.position, total: r.total, bookmarked: r.bookmarked === 1, completedAt: r.completedAt, lastReadAt: r.lastReadAt, secondsRead: r.secondsRead });
const COLS = "position, total, bookmarked, completed_at_utc AS completedAt, last_read_at_utc AS lastReadAt, seconds_read AS secondsRead";

export async function getState(db: SQLiteDatabase, kind: Kind, id: string): Promise<ReadState> {
  const r = await db.getFirstAsync<any>(`SELECT ${COLS} FROM reading_state WHERE source_kind = ? AND source_id = ?`, [kind, id]);
  return r ? rowToState(r) : EMPTY_STATE;
}
export async function stateMap(db: SQLiteDatabase, lang: Lang): Promise<Map<string, ReadState>> {
  const rows = await db.getAllAsync<any>(`SELECT source_kind AS k, source_id AS id, ${COLS} FROM reading_state WHERE language_code = ?`, [lang]);
  return new Map(rows.map((r: any) => [`${r.k}:${r.id}`, rowToState(r)]));
}
export const stateKey = (kind: Kind, id: string) => `${kind}:${id}`;

/**
 * Save where the learner is. `position` is the index of the first visible/last read sentence (or paragraph for imported texts),
 * `total` the number of such units. Reaching the end marks the item finished once; going back never un-finishes it.
 */
export async function savePosition(db: SQLiteDatabase, kind: Kind, id: string, lang: Lang, position: number, total: number, now = new Date()): Promise<void> {
  const pos = Math.max(0, Math.min(Math.floor(position), Math.max(total, 0)));
  const done = total > 0 && pos >= total ? now.toISOString() : null;
  await db.runAsync(
    `INSERT INTO reading_state(source_kind, source_id, language_code, position, total, completed_at_utc, last_read_at_utc) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(source_kind, source_id) DO UPDATE SET position = excluded.position, total = excluded.total,
       completed_at_utc = COALESCE(reading_state.completed_at_utc, excluded.completed_at_utc), last_read_at_utc = excluded.last_read_at_utc`,
    [kind, id, lang, pos, total, done, now.toISOString()]);
}
export async function setBookmark(db: SQLiteDatabase, kind: Kind, id: string, lang: Lang, on: boolean): Promise<void> {
  await db.runAsync(
    `INSERT INTO reading_state(source_kind, source_id, language_code, bookmarked) VALUES (?,?,?,?)
     ON CONFLICT(source_kind, source_id) DO UPDATE SET bookmarked = excluded.bookmarked`, [kind, id, lang, on ? 1 : 0]);
}
/** Start over: position back to the beginning; the finished mark, bookmark and totals of time are kept. */
export const restart = (db: SQLiteDatabase, kind: Kind, id: string) =>
  db.runAsync("UPDATE reading_state SET position = 0 WHERE source_kind = ? AND source_id = ?", [kind, id]);
export const forget = (db: SQLiteDatabase, kind: Kind, id: string) =>
  db.runAsync("DELETE FROM reading_state WHERE source_kind = ? AND source_id = ?", [kind, id]);

/** Record one reading session (time on the page). Shares study_session with flashcards and lessons: no second analytics store. */
export async function recordReadingSession(db: SQLiteDatabase, kind: Kind, id: string, lang: Lang, startedAt: Date, seconds: number): Promise<void> {
  const s = Math.max(0, Math.round(seconds));
  if (s < 3) return; // an accidental open is not a reading session
  await db.runAsync("INSERT INTO study_session(id, language_code, activity, started_at_utc, duration_seconds) VALUES (?,?,?,?,?)", [uuid4(), lang, "reading", startedAt.toISOString(), s]);
  await db.runAsync("UPDATE reading_state SET seconds_read = seconds_read + ? WHERE source_kind = ? AND source_id = ?", [s, kind, id]);
}
