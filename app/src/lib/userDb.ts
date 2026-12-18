// user.sqlite: created from the shared schema, never replaced by content updates, never attached to content.
import * as SQLite from "expo-sqlite";
import { USER_SCHEMA_SQL } from "./userSchema";
import { uuid4 } from "./logic";
import type { Detail } from "./contentDb";

export type SavedWord = {
  id: string;
  contentRef: string;
  lang: string;
  snapshot: Snapshot;
  status: string;
  createdAt: string;
};
export type Snapshot = {
  lemma: string;
  readings: string[];
  glosses: string[];
  level: string | null;
  packId: string;
};

export async function openUserDb(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("user.sqlite", {
    useNewConnection: true,
  });
  await db.execAsync(USER_SCHEMA_SQL); // idempotent: CREATE TABLE IF NOT EXISTS / INSERT OR IGNORE
  return db;
}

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
  db: SQLite.SQLiteDatabase,
  d: Detail,
  packId: string,
): Promise<boolean> {
  const r = await db.runAsync(
    "INSERT OR IGNORE INTO saved_word(id, content_ref, language_code, snapshot_json, status, created_at_utc) VALUES (?,?,?,?,?,?)",
    [
      uuid4(),
      d.id,
      d.lang,
      JSON.stringify(snapshotOf(d, packId)),
      "new",
      new Date().toISOString(),
    ],
  );
  return r.changes > 0;
}

export async function isSaved(
  db: SQLite.SQLiteDatabase,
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

export async function removeWord(
  db: SQLite.SQLiteDatabase,
  id: string,
): Promise<void> {
  await db.runAsync("DELETE FROM saved_word WHERE id = ?", [id]);
}

export async function listSaved(
  db: SQLite.SQLiteDatabase,
): Promise<SavedWord[]> {
  const rows = await db.getAllAsync<{
    id: string;
    content_ref: string;
    language_code: string;
    snapshot_json: string;
    status: string;
    created_at_utc: string;
  }>(
    "SELECT id, content_ref, language_code, snapshot_json, status, created_at_utc FROM saved_word ORDER BY created_at_utc DESC",
  );
  return rows.map((r) => ({
    id: r.id,
    contentRef: r.content_ref,
    lang: r.language_code,
    snapshot: JSON.parse(r.snapshot_json),
    status: r.status,
    createdAt: r.created_at_utc,
  }));
}

import { parseSettings, serializeSetting, Settings } from "./logic";
export async function loadSettings(
  db: SQLite.SQLiteDatabase,
): Promise<Settings> {
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    "SELECT key, value FROM setting",
  );
  return parseSettings(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}
export async function saveSettings(
  db: SQLite.SQLiteDatabase,
  patch: Partial<Settings>,
): Promise<void> {
  for (const [k, v] of Object.entries(patch))
    await db.runAsync(
      "INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      [k, serializeSetting(v as any)],
    );
}
