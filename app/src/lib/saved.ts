// Saving a dictionary entry as a saved word (shared by the dictionary screens and guided lessons).
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import type { Detail } from "./contentDb.ts";

export type Snapshot = {
  lemma: string;
  readings: string[];
  glosses: string[];
  level: string | null;
  packId: string;
};

export function snapshotOf(d: Detail, packId: string): Snapshot {
  const marked = d.pronunciations
    .filter((p) => p.type === "pinyin-marked")
    .map((p) => p.value);
  const lvl = d.levels[0];
  return {
    lemma: d.lemma,
    readings: [...new Set(marked)].slice(0, 2),
    glosses: d.senses.flatMap((s) => s.glosses.map((g) => g.text)).slice(0, 3),
    level: lvl ? `${lvl.scale} ${lvl.label}` : null,
    packId,
  };
}

export async function saveWord(
  db: SQLiteDatabase,
  d: Detail,
  packId: string,
): Promise<string> {
  await db.runAsync(
    "INSERT OR IGNORE INTO saved_word(id, content_ref, language_code, snapshot_json, status, created_at_utc) VALUES (?,?,?,?,?,?)",
    [uuid4(), d.id, d.lang, JSON.stringify(snapshotOf(d, packId)), "new", new Date().toISOString()],
  );
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM saved_word WHERE language_code = ? AND content_ref = ?",
    [d.lang, d.id],
  );
  return row!.id;
}

export async function isSaved(
  db: SQLiteDatabase,
  lang: string,
  ref: string,
): Promise<boolean> {
  return (
    (await db.getFirstAsync(
      "SELECT 1 AS x FROM saved_word WHERE language_code = ? AND content_ref = ?",
      [lang, ref],
    )) != null
  );
}


/**
 * Mark a saved word as known (the learner already knows it) or undo that. A known word leaves the review queue: its card is
 * suspended, never deleted, so review history stays intact and "not known after all" restores it. No second scheduler is involved.
 */
export async function setKnown(db: SQLiteDatabase, savedWordId: string, known: boolean): Promise<void> {
  await db.runAsync("UPDATE saved_word SET status = ? WHERE id = ?", [known ? "known" : "new", savedWordId]);
  await db.runAsync("UPDATE card SET suspended = ? WHERE saved_word_id = ?", [known ? 1 : 0, savedWordId]);
}
