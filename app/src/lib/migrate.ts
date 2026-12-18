import type { SQLiteDatabase } from "expo-sqlite";
import { USER_MIGRATIONS } from "./userMigrations.ts";

export const LATEST_USER_SCHEMA = 1 + USER_MIGRATIONS.length;

/** Apply pending user-schema migrations, each in its own transaction (rolled back on any error). */
export async function migrateUserDb(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ value: string }>("SELECT value FROM schema_meta WHERE key = 'schema_version'");
  let v = Number(row?.value ?? 1);
  if (!Number.isInteger(v) || v < 1) throw new Error("Unreadable user data version");
  if (v > LATEST_USER_SCHEMA)
    throw new Error("Your data was created by a newer version of the app. Update the app; nothing was changed.");
  for (const m of USER_MIGRATIONS) {
    if (m.version <= v) continue;
    await db.execAsync("BEGIN IMMEDIATE");
    try {
      // Re-check under the write lock: another connection may have migrated since the read above.
      const cur = await db.getFirstAsync<{ value: string }>("SELECT value FROM schema_meta WHERE key = 'schema_version'");
      if (Number(cur?.value ?? 1) < m.version) await db.execAsync(m.sql);
      await db.execAsync("COMMIT");
      v = m.version;
    } catch (e) {
      await db.execAsync("ROLLBACK");
      throw e;
    }
  }
  return v;
}
