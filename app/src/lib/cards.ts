// Flashcards and FSRS scheduling. Persistence: user.sqlite (card, review_log, study_session).
// Scheduling is delegated to ts-fsrs (no hand-written formulas); the clock is always injected (UTC ISO strings stored).
import type { SQLiteDatabase } from "expo-sqlite";
import { createEmptyCard, fsrs, State } from "ts-fsrs";
import type { Card, Grade } from "ts-fsrs";
import type { Snapshot } from "./userDb.ts";
import { uuid4 } from "./logic.ts";

export const SCHEDULER_VERSION = "ts-fsrs@5.4.2";
export type Lang = "en" | "zh";
export type Rating = 1 | 2 | 3 | 4; // Again, Hard, Good, Easy

const scheduler = fsrs(); // default parameters, no fuzz: deterministic
const iso = (d: Date) => d.toISOString();

export function encodeState(c: Card): string {
  return JSON.stringify(c);
}
export function decodeState(json: string): Card {
  const o = JSON.parse(json);
  const num = (k: string) => {
    if (typeof o[k] !== "number" || !Number.isFinite(o[k])) throw new Error(`Bad card state: ${k}`);
    return o[k] as number;
  };
  const due = new Date(o.due);
  if (Number.isNaN(due.getTime())) throw new Error("Bad card state: due");
  if (![0, 1, 2, 3].includes(o.state)) throw new Error("Bad card state: state");
  let last: Date | undefined;
  if (o.last_review != null) {
    last = new Date(o.last_review);
    if (Number.isNaN(last.getTime())) throw new Error("Bad card state: last_review");
  }
  return { ...o, due, last_review: last, stability: num("stability"), difficulty: num("difficulty"), reps: num("reps"), lapses: num("lapses"), state: o.state as State };
}
export const newCardState = (now: Date) => encodeState(createEmptyCard(now));

/** What each rating would schedule, for the button labels. */
export function previewIntervals(stateJson: string, now: Date): Record<Rating, Date> {
  const r = scheduler.repeat(decodeState(stateJson), now);
  return { 1: r[1].card.due, 2: r[2].card.due, 3: r[3].card.due, 4: r[4].card.due };
}

export type QueueCard = {
  id: string; savedWordId: string; lang: Lang; stateJson: string; isNew: boolean;
  contentRef: string; snapshot: Snapshot; note: string | null;
};

/** Create one card per saved word that is in at least one deck (optionally only a given deck) and has none yet. */
export async function ensureCards(db: SQLiteDatabase, lang: Lang, deckId: string | null, now: Date): Promise<number> {
  const empty = newCardState(now);
  const r = await db.runAsync(
    `INSERT INTO card(id, saved_word_id, language_code, content_ref, front, back, due_at_utc, scheduler_version, state_json, created_at_utc, suspended)
     SELECT lower(hex(randomblob(16))), s.id, s.language_code, s.content_ref,
            COALESCE(json_extract(s.snapshot_json, '$.lemma'), ''), COALESCE(json_extract(s.snapshot_json, '$.glosses[0]'), ''),
            ?, ?, ?, ?, 0
       FROM saved_word s
      WHERE s.language_code = ? AND s.status <> 'known'
        AND EXISTS (SELECT 1 FROM deck_word w WHERE w.saved_word_id = s.id ${deckId ? "AND w.deck_id = ?" : ""})
        AND NOT EXISTS (SELECT 1 FROM card c WHERE c.saved_word_id = s.id)`,
    deckId ? [iso(now), SCHEDULER_VERSION, empty, iso(now), lang, deckId] : [iso(now), SCHEDULER_VERSION, empty, iso(now), lang],
  );
  return r.changes;
}

const CARD_COLS = `c.id AS id, c.saved_word_id AS sw, c.language_code AS lang, c.state_json AS st, c.content_ref AS ref, s.snapshot_json AS snap, s.note AS note, c.created_at_utc AS created`;
const scope = (deckId: string | null) => (deckId ? "JOIN deck_word dw ON dw.saved_word_id = s.id AND dw.deck_id = ?" : "");
const toCard = (r: any, isNew: boolean): QueueCard => ({
  id: r.id, savedWordId: r.sw, lang: r.lang, stateJson: r.st, isNew, contentRef: r.ref, snapshot: JSON.parse(r.snap), note: r.note ?? null,
});

/** New cards already introduced today (first non-undone review is on/after dayStart). */
export async function newIntroducedToday(db: SQLiteDatabase, lang: Lang, dayStart: Date): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM (SELECT card_id, MIN(reviewed_at_utc) AS m FROM review_log WHERE undone_at_utc IS NULL GROUP BY card_id HAVING m >= ?) x
       JOIN card c ON c.id = x.card_id WHERE c.language_code = ?`,
    [iso(dayStart), lang],
  );
  return r?.n ?? 0;
}

/** Due reviews (oldest first, capped) followed by new cards up to the remaining daily quota. */
export async function getQueue(db: SQLiteDatabase, o: { lang: Lang; deckId: string | null; now: Date; dayStart: Date; newLimit: number; maxDue?: number }): Promise<QueueCard[]> {
  const p = (extra: any[]) => (o.deckId ? [o.deckId, ...extra] : extra);
  const due = await db.getAllAsync<any>(
    `SELECT ${CARD_COLS} FROM card c JOIN saved_word s ON s.id = c.saved_word_id ${scope(o.deckId)}
      WHERE c.language_code = ? AND c.suspended = 0 AND json_extract(c.state_json, '$.state') != 0 AND c.due_at_utc <= ?
      GROUP BY c.id ORDER BY c.due_at_utc, c.id LIMIT ?`,
    p([o.lang, iso(o.now), o.maxDue ?? 200]),
  );
  const quota = Math.max(0, o.newLimit - (await newIntroducedToday(db, o.lang, o.dayStart)));
  const fresh = quota
    ? await db.getAllAsync<any>(
        `SELECT ${CARD_COLS} FROM card c JOIN saved_word s ON s.id = c.saved_word_id ${scope(o.deckId)}
          WHERE c.language_code = ? AND c.suspended = 0 AND json_extract(c.state_json, '$.state') = 0
          GROUP BY c.id ORDER BY s.created_at_utc, c.id LIMIT ?`,
        p([o.lang, quota]),
      )
    : [];
  return [...due.map((r) => toCard(r, false)), ...fresh.map((r) => toCard(r, true))];
}

export type RateResult = { status: "applied" | "duplicate"; due: Date; state: State; stateJson: string };
export class ReviewError extends Error {}

/** Apply one rating atomically. `eventId` makes the call idempotent (a repeat returns "duplicate" and changes nothing). */
export async function rateCard(db: SQLiteDatabase, o: { cardId: string; rating: Rating; now: Date; eventId: string }): Promise<RateResult> {
  await db.execAsync("BEGIN IMMEDIATE");
  try {
    const row = await db.getFirstAsync<{ state_json: string }>("SELECT state_json FROM card WHERE id = ?", [o.cardId]);
    if (!row) throw new ReviewError("Card not found");
    const prev = decodeState(row.state_json);
    if (await db.getFirstAsync("SELECT 1 AS x FROM review_log WHERE id = ?", [o.eventId])) {
      await db.execAsync("COMMIT");
      return { status: "duplicate", due: prev.due, state: prev.state, stateJson: row.state_json };
    }
    const next = scheduler.next(prev, o.now, o.rating as Grade).card;
    const nextJson = encodeState(next);
    await db.runAsync(
      "INSERT INTO review_log(id, card_id, reviewed_at_utc, rating, scheduler_version, previous_state_json, next_state_json) VALUES (?,?,?,?,?,?,?)",
      [o.eventId, o.cardId, iso(o.now), o.rating, SCHEDULER_VERSION, row.state_json, nextJson],
    );
    const u = await db.runAsync("UPDATE card SET due_at_utc = ?, state_json = ?, scheduler_version = ? WHERE id = ? AND state_json = ?", [iso(next.due), nextJson, SCHEDULER_VERSION, o.cardId, row.state_json]);
    if (u.changes !== 1) throw new ReviewError("Card changed during review");
    await db.execAsync("COMMIT");
    return { status: "applied", due: next.due, state: next.state, stateJson: nextJson };
  } catch (e) {
    await db.execAsync("ROLLBACK");
    throw e;
  }
}

/** Undo a review: restore the previous state and flag the log row (history is never deleted). Only the latest, un-superseded review can be undone. */
export async function undoReview(db: SQLiteDatabase, o: { eventId: string; now: Date }): Promise<boolean> {
  await db.execAsync("BEGIN IMMEDIATE");
  try {
    const log = await db.getFirstAsync<{ card_id: string; previous_state_json: string; next_state_json: string; undone_at_utc: string | null }>(
      "SELECT card_id, previous_state_json, next_state_json, undone_at_utc FROM review_log WHERE id = ?", [o.eventId]);
    const card = log ? await db.getFirstAsync<{ state_json: string }>("SELECT state_json FROM card WHERE id = ?", [log.card_id]) : null;
    if (!log || !card || log.undone_at_utc || card.state_json !== log.next_state_json) {
      await db.execAsync("ROLLBACK");
      return false;
    }
    const prev = decodeState(log.previous_state_json);
    await db.runAsync("UPDATE card SET state_json = ?, due_at_utc = ? WHERE id = ?", [log.previous_state_json, iso(prev.due), log.card_id]);
    await db.runAsync("UPDATE review_log SET undone_at_utc = ? WHERE id = ?", [iso(o.now), o.eventId]);
    await db.execAsync("COMMIT");
    return true;
  } catch (e) {
    await db.execAsync("ROLLBACK");
    throw e;
  }
}

export type DeckStudy = { id: string; name: string; due: number; fresh: number };
/** Per-deck due/new counts for a language (new capped by the remaining daily quota, shared across decks). */
export async function deckStudyCounts(db: SQLiteDatabase, o: { lang: Lang; now: Date; dayStart: Date; newLimit: number }): Promise<{ decks: DeckStudy[]; total: { due: number; fresh: number } }> {
  const quota = Math.max(0, o.newLimit - (await newIntroducedToday(db, o.lang, o.dayStart)));
  const rows = await db.getAllAsync<{ id: string; name: string; due: number; fresh: number }>(
    `SELECT d.id AS id, d.name AS name,
            COUNT(DISTINCT CASE WHEN c.suspended = 0 AND json_extract(c.state_json, '$.state') != 0 AND c.due_at_utc <= ? THEN c.id END) AS due,
            COUNT(DISTINCT CASE WHEN c.suspended = 0 AND json_extract(c.state_json, '$.state') = 0 THEN c.id END) AS fresh
       FROM deck d LEFT JOIN deck_word w ON w.deck_id = d.id LEFT JOIN card c ON c.saved_word_id = w.saved_word_id
      WHERE d.language_code = ? GROUP BY d.id ORDER BY (d.name = 'Saved') DESC, d.created_at_utc, d.name`,
    [iso(o.now), o.lang],
  );
  const decks = rows.map((r) => ({ ...r, fresh: Math.min(r.fresh, quota) }));
  const all = await db.getFirstAsync<{ due: number; fresh: number }>(
    `SELECT COUNT(DISTINCT CASE WHEN json_extract(c.state_json, '$.state') != 0 AND c.due_at_utc <= ? THEN c.id END) AS due,
            COUNT(DISTINCT CASE WHEN json_extract(c.state_json, '$.state') = 0 THEN c.id END) AS fresh
       FROM card c WHERE c.language_code = ? AND c.suspended = 0 AND EXISTS (SELECT 1 FROM deck_word w WHERE w.saved_word_id = c.saved_word_id)`,
    [iso(o.now), o.lang],
  );
  return { decks, total: { due: all?.due ?? 0, fresh: Math.min(all?.fresh ?? 0, quota) } };
}

export async function startSession(db: SQLiteDatabase, lang: Lang, now: Date): Promise<string> {
  const id = uuid4();
  await db.runAsync("INSERT INTO study_session(id, language_code, activity, started_at_utc) VALUES (?,?,?,?)", [id, lang, "flashcards", iso(now)]);
  return id;
}
export async function endSession(db: SQLiteDatabase, id: string, startedAt: Date, now: Date): Promise<void> {
  await db.runAsync("UPDATE study_session SET duration_seconds = ? WHERE id = ?", [Math.max(0, Math.round((now.getTime() - startedAt.getTime()) / 1000)), id]);
}

export async function cardStatsForWord(db: SQLiteDatabase, savedWordId: string): Promise<{ cards: number; reviews: number }> {
  const r = await db.getFirstAsync<{ cards: number; reviews: number }>(
    `SELECT COUNT(DISTINCT c.id) AS cards, COUNT(l.id) AS reviews FROM card c LEFT JOIN review_log l ON l.card_id = c.id WHERE c.saved_word_id = ?`, [savedWordId]);
  return { cards: r?.cards ?? 0, reviews: r?.reviews ?? 0 };
}
/** Delete a saved word together with its cards and review history, atomically. */
export async function removeSavedWord(db: SQLiteDatabase, savedWordId: string): Promise<void> {
  await db.execAsync("BEGIN IMMEDIATE");
  try {
    await db.runAsync("DELETE FROM review_log WHERE card_id IN (SELECT id FROM card WHERE saved_word_id = ?)", [savedWordId]);
    await db.runAsync("DELETE FROM card WHERE saved_word_id = ?", [savedWordId]);
    await db.runAsync("DELETE FROM saved_word WHERE id = ?", [savedWordId]); // deck memberships cascade
    await db.execAsync("COMMIT");
  } catch (e) {
    await db.execAsync("ROLLBACK");
    throw e;
  }
}

export async function getCardState(db: SQLiteDatabase, cardId: string): Promise<string | null> {
  return (await db.getFirstAsync<{ state_json: string }>("SELECT state_json FROM card WHERE id = ?", [cardId]))?.state_json ?? null;
}
