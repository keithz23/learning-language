import type { SQLiteDatabase } from "expo-sqlite";
import type { SavedWord } from "./userDb.ts";
import { uuid4 } from "./logic.ts";

export type Lang = "en" | "zh";
export type DeckRow = { id: string; name: string; count: number };
export const DEFAULT_DECK = "Saved";
export const MAX_NOTE = 500;

export class DeckError extends Error {
  code: "empty" | "too-long" | "duplicate" | "missing";
  constructor(code: "empty" | "too-long" | "duplicate" | "missing", message: string) {
    super(message);
    this.code = code;
  }
}
export function validateDeckName(raw: string): string {
  const n = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (!n) throw new DeckError("empty", "Enter a deck name");
  if ([...n].length > 40) throw new DeckError("too-long", "Use 40 characters or fewer");
  return n;
}
const isUnique = (e: any) => /UNIQUE|constraint/i.test(String(e?.message ?? e));

export async function createDeck(db: SQLiteDatabase, lang: Lang, rawName: string): Promise<string> {
  const name = validateDeckName(rawName);
  const id = uuid4();
  try {
    await db.runAsync("INSERT INTO deck(id, language_code, name, created_at_utc) VALUES (?,?,?,?)", [id, lang, name, new Date().toISOString()]);
  } catch (e) {
    if (isUnique(e)) throw new DeckError("duplicate", "A deck with that name already exists");
    throw e;
  }
  return id;
}
export async function renameDeck(db: SQLiteDatabase, id: string, rawName: string): Promise<void> {
  const name = validateDeckName(rawName);
  try {
    const r = await db.runAsync("UPDATE deck SET name = ? WHERE id = ?", [name, id]);
    if (r.changes === 0) throw new DeckError("missing", "Deck not found");
  } catch (e) {
    if (isUnique(e)) throw new DeckError("duplicate", "A deck with that name already exists");
    throw e;
  }
}
/** Removes the deck and its memberships only; saved words are kept. */
export async function deleteDeck(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync("DELETE FROM deck WHERE id = ?", [id]);
}
export async function listDecks(db: SQLiteDatabase, lang: Lang): Promise<DeckRow[]> {
  return db.getAllAsync<DeckRow>(
    `SELECT d.id AS id, d.name AS name, COUNT(w.saved_word_id) AS count
       FROM deck d LEFT JOIN deck_word w ON w.deck_id = d.id
      WHERE d.language_code = ? GROUP BY d.id
      ORDER BY (d.name = ?) DESC, d.created_at_utc, d.name`,
    [lang, DEFAULT_DECK],
  );
}
export async function getDeck(db: SQLiteDatabase, id: string): Promise<{ id: string; name: string; lang: Lang } | null> {
  return db.getFirstAsync("SELECT id, name, language_code AS lang FROM deck WHERE id = ?", [id]);
}
export async function ensureDefaultDeck(db: SQLiteDatabase, lang: Lang): Promise<string> {
  const row = await db.getFirstAsync<{ id: string }>("SELECT id FROM deck WHERE language_code = ? AND name = ?", [lang, DEFAULT_DECK]);
  return row ? row.id : createDeck(db, lang, DEFAULT_DECK);
}
export async function setDeckMembership(db: SQLiteDatabase, deckId: string, savedWordId: string, on: boolean): Promise<void> {
  if (on)
    await db.runAsync("INSERT OR IGNORE INTO deck_word(deck_id, saved_word_id, added_at_utc) VALUES (?,?,?)", [deckId, savedWordId, new Date().toISOString()]);
  else await db.runAsync("DELETE FROM deck_word WHERE deck_id = ? AND saved_word_id = ?", [deckId, savedWordId]);
}
export async function deckIdsForWord(db: SQLiteDatabase, savedWordId: string): Promise<string[]> {
  return (await db.getAllAsync<{ deck_id: string }>("SELECT deck_id FROM deck_word WHERE saved_word_id = ?", [savedWordId])).map((r) => r.deck_id);
}
export async function listDeckWords(db: SQLiteDatabase, deckId: string): Promise<SavedWord[]> {
  const rows = await db.getAllAsync<any>(
    `SELECT s.id, s.content_ref, s.language_code, s.snapshot_json, s.status, s.created_at_utc, s.note
       FROM deck_word w JOIN saved_word s ON s.id = w.saved_word_id
      WHERE w.deck_id = ? ORDER BY w.added_at_utc DESC, s.id`,
    [deckId],
  );
  return rows.map((r) => ({ id: r.id, contentRef: r.content_ref, lang: r.language_code, snapshot: JSON.parse(r.snapshot_json), status: r.status, createdAt: r.created_at_utc, note: r.note ?? null }));
}
export async function getSavedByRef(db: SQLiteDatabase, lang: string, ref: string): Promise<{ id: string; note: string | null } | null> {
  return db.getFirstAsync("SELECT id, note FROM saved_word WHERE language_code = ? AND content_ref = ?", [lang, ref]);
}
/** Personal meaning/note. Blank clears it. */
export async function setNote(db: SQLiteDatabase, savedWordId: string, raw: string): Promise<string | null> {
  const n = raw.normalize("NFC").trim().slice(0, MAX_NOTE);
  await db.runAsync("UPDATE saved_word SET note = ? WHERE id = ?", [n || null, savedWordId]);
  return n || null;
}
