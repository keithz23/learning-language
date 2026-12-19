// user.sqlite: created from the shared schema, never replaced by content updates, never attached to content.
import * as SQLite from "expo-sqlite";
import { USER_SCHEMA_SQL } from "./userSchema";
import { migrateUserDb } from "./migrate";
export { isSaved, saveWord, snapshotOf } from "./saved";

export type SavedWord = {
  id: string;
  contentRef: string;
  lang: string;
  snapshot: Snapshot;
  status: string;
  createdAt: string;
  note: string | null;
};
export type { Snapshot } from "./saved";
import type { Snapshot } from "./saved";

export async function openUserDb(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("user.sqlite", {
    useNewConnection: true,
  });
  await db.execAsync(USER_SCHEMA_SQL); // idempotent base (v1): CREATE TABLE IF NOT EXISTS / INSERT OR IGNORE
  await migrateUserDb(db); // v1 -> latest, transactional
  await db.execAsync("PRAGMA foreign_keys = ON");
  return db;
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
    note: string | null;
  }>(
    "SELECT id, content_ref, language_code, snapshot_json, status, created_at_utc, note FROM saved_word ORDER BY created_at_utc DESC",
  );
  return rows.map((r) => ({
    id: r.id,
    contentRef: r.content_ref,
    lang: r.language_code,
    snapshot: JSON.parse(r.snapshot_json),
    status: r.status,
    createdAt: r.created_at_utc,
    note: r.note ?? null,
  }));
}

import { langKey, LangPrefs, Mode, parseSettings, serializeSetting, Settings } from "./logic";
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
  patch: Partial<Omit<Settings, "langPrefs" | "levelEn">>,
): Promise<void> {
  for (const [k, v] of Object.entries(patch))
    await db.runAsync(
      "INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      [k, serializeSetting(v as any)],
    );
}

const upsert = (db: SQLite.SQLiteDatabase, k: string, v: string | number) =>
  db.runAsync("INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [k, serializeSetting(v)]);
/** Per-language preferences: only that language's keys are written, so the other language is untouched. */
export async function saveLangPrefs(db: SQLite.SQLiteDatabase, lang: Mode, patch: Partial<LangPrefs>): Promise<void> {
  if (patch.dailyGoal !== undefined) await upsert(db, langKey("dailyGoal", lang), patch.dailyGoal);
  if (patch.newPerDay !== undefined) await upsert(db, langKey("newPerDay", lang), patch.newPerDay);
}
export async function saveEnglishLevel(db: SQLite.SQLiteDatabase, level: string): Promise<void> {
  await upsert(db, "level_en", level);
}
