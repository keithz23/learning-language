// AI answers and counters live in their own file (ai.sqlite), apart from user.sqlite: clearing them, or deleting the whole file, cannot touch learning history.
// Prompts are never stored: only a hash of the request, the answer, and counts.
import type { SQLiteDatabase } from "expo-sqlite";

export type StoredAnswer = { key: string; task: string; lang: string; provider: string; model: string; refs: string[]; output: string; warnings: string[]; createdAt: string };
export interface AiStore {
  get(key: string): Promise<StoredAnswer | null>;
  put(a: StoredAnswer): Promise<void>;
  list(limit?: number): Promise<StoredAnswer[]>;
  /** Removes every stored answer. Today's request count stays, so clearing is not a way around the limit. */
  clear(): Promise<void>;
  countRequest(day: string): Promise<void>;
  addTokens(day: string, input: number, output: number): Promise<void>;
  usage(day: string): Promise<{ requests: number; inputTokens: number; outputTokens: number }>;
}
export const AI_DB_SQL = `CREATE TABLE IF NOT EXISTS ai_answer(key TEXT PRIMARY KEY, task TEXT NOT NULL, language_code TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, refs_json TEXT NOT NULL, output_json TEXT NOT NULL, warnings_json TEXT NOT NULL, created_at_utc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_usage(day TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0);`;
export const MAX_ANSWERS = 200;
export function sqliteAiStore(db: SQLiteDatabase): AiStore {
  const row = (r: any): StoredAnswer => ({ key: r.key, task: r.task, lang: r.language_code, provider: r.provider, model: r.model, refs: JSON.parse(r.refs_json), output: r.output_json, warnings: JSON.parse(r.warnings_json), createdAt: r.created_at_utc });
  return {
    get: async (key) => { const r = await db.getFirstAsync<any>("SELECT * FROM ai_answer WHERE key = ?", [key]); return r ? row(r) : null; },
    put: async (a) => {
      await db.runAsync("INSERT OR REPLACE INTO ai_answer VALUES(?,?,?,?,?,?,?,?,?)", [a.key, a.task, a.lang, a.provider, a.model, JSON.stringify(a.refs), a.output, JSON.stringify(a.warnings), a.createdAt]);
      await db.runAsync("DELETE FROM ai_answer WHERE key NOT IN (SELECT key FROM ai_answer ORDER BY created_at_utc DESC LIMIT ?)", [MAX_ANSWERS]);
    },
    list: async (limit = 50) => (await db.getAllAsync<any>("SELECT * FROM ai_answer ORDER BY created_at_utc DESC LIMIT ?", [limit])).map(row),
    clear: async () => { await db.runAsync("DELETE FROM ai_answer", []); },
    countRequest: async (day) => { await db.runAsync("INSERT INTO ai_usage(day,requests) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET requests = requests + 1", [day]); },
    addTokens: async (day, i, o) => { await db.runAsync("UPDATE ai_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE day = ?", [i, o, day]); },
    usage: async (day) => { const r = await db.getFirstAsync<any>("SELECT * FROM ai_usage WHERE day = ?", [day]); return { requests: r?.requests ?? 0, inputTokens: r?.input_tokens ?? 0, outputTokens: r?.output_tokens ?? 0 }; },
  };
}
