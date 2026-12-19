// Reader display preferences (stored in the user database's setting table, not per text). Highlighting can be turned off.
import type { SQLiteDatabase } from "expo-sqlite";
import type { Lang } from "./reader.ts";

export const FONT_STEPS = [0.85, 1, 1.15, 1.3, 1.5] as const;
export const SPACINGS = ["compact", "normal", "relaxed"] as const;
export type ReaderPrefs = { highlight: boolean; font: number; spacing: (typeof SPACINGS)[number] };
export const DEFAULT_PREFS: ReaderPrefs = { highlight: true, font: 1, spacing: "normal" };
export function parsePrefs(kv: Record<string, string>): ReaderPrefs {
  const f = Number(kv.reader_font);
  return {
    highlight: kv.reader_highlight === undefined ? DEFAULT_PREFS.highlight : kv.reader_highlight === "1",
    font: (FONT_STEPS as readonly number[]).includes(f) ? f : DEFAULT_PREFS.font,
    spacing: (SPACINGS as readonly string[]).includes(kv.reader_spacing) ? (kv.reader_spacing as ReaderPrefs["spacing"]) : DEFAULT_PREFS.spacing,
  };
}
export async function loadPrefs(db: SQLiteDatabase): Promise<ReaderPrefs> {
  const rows = await db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM setting WHERE key LIKE 'reader\\_%' ESCAPE '\\'");
  return parsePrefs(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}
export async function savePrefs(db: SQLiteDatabase, p: Partial<ReaderPrefs>): Promise<void> {
  const kv: [string, string][] = [];
  if (p.highlight !== undefined) kv.push(["reader_highlight", p.highlight ? "1" : "0"]);
  if (p.font !== undefined) kv.push(["reader_font", String(p.font)]);
  if (p.spacing !== undefined) kv.push(["reader_spacing", p.spacing]);
  for (const [k, v] of kv) await db.runAsync("INSERT INTO setting(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, v]);
}
const BASE: Record<Lang, number> = { en: 19, zh: 22 };
const LINE: Record<Lang, Record<ReaderPrefs["spacing"], number>> = { en: { compact: 1.4, normal: 1.6, relaxed: 1.9 }, zh: { compact: 1.55, normal: 1.75, relaxed: 2.05 } };
/** Pixel metrics for the body text. Chinese is set larger and with more leading because characters are denser. */
export const readerMetrics = (p: ReaderPrefs, lang: Lang) => ({ fontSize: Math.round(BASE[lang] * p.font), lineHeight: Math.round(BASE[lang] * p.font * LINE[lang][p.spacing]) });
