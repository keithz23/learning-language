import type { SQLiteDatabase } from "expo-sqlite";
import { computeStreak } from "./logic.ts";
import type { Lang } from "./cards.ts";

const STREAK_LOOKBACK_DAYS = 400;

/** Reviews made today for a language (undone reviews excluded). */
export async function reviewsToday(db: SQLiteDatabase, lang: Lang, dayStart: Date): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM review_log l JOIN card c ON c.id = l.card_id
      WHERE c.language_code = ? AND l.undone_at_utc IS NULL AND l.reviewed_at_utc >= ?`,
    [lang, dayStart.toISOString()],
  );
  return r?.n ?? 0;
}

export async function currentStreak(db: SQLiteDatabase, lang: Lang, now: Date): Promise<number> {
  const since = new Date(now.getTime() - STREAK_LOOKBACK_DAYS * 86400000);
  const rows = await db.getAllAsync<{ t: string }>(
    `SELECT l.reviewed_at_utc AS t FROM review_log l JOIN card c ON c.id = l.card_id
      WHERE c.language_code = ? AND l.undone_at_utc IS NULL AND l.reviewed_at_utc >= ?`,
    [lang, since.toISOString()],
  );
  return computeStreak(rows.map((r) => new Date(r.t)), now);
}
