import * as SQLite from 'expo-sqlite';
import type { ActivePack } from './packs';

const toPath = (uri: string) => (uri.startsWith('file://') ? decodeURI(uri.slice(7)) : uri);

/** Opens the active content pack; query_only guards against accidental writes (expo-sqlite has no read-only flag). */
export async function openContent(pack: ActivePack): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync('content.sqlite', { useNewConnection: true }, toPath(pack.dirUri));
  await db.execAsync('PRAGMA query_only = ON');
  return db;
}
