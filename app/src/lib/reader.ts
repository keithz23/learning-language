import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";

export type Lang = "en" | "zh";
export type Token = { text: string; word: boolean };

export const MAX_WORD_LEN = 8; // longest Chinese headword we try to match
export const MAX_BODY = 30000;
export const MAX_TITLE = 80;

const CJK = /[㐀-䶿一-鿿豈-﫿]/;
const EN_WORD = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;

/** Every substring (1..MAX_WORD_LEN chars) of each Chinese run: the dictionary keys worth checking. */
export function candidateKeys(text: string): Set<string> {
  const keys = new Set<string>();
  const chars = [...text];
  let i = 0;
  while (i < chars.length) {
    if (!CJK.test(chars[i])) { i++; continue; }
    let j = i;
    while (j < chars.length && CJK.test(chars[j])) j++;
    for (let a = i; a < j; a++)
      for (let len = 1; len <= MAX_WORD_LEN && a + len <= j; len++) keys.add(chars.slice(a, a + len).join(""));
    i = j;
  }
  return keys;
}

/** Split text into tokens. Chinese: greedy longest match against `known`; English: words. Everything else is plain. */
export function tokenize(text: string, lang: Lang, known: Set<string>): Token[] {
  const out: Token[] = [];
  const push = (t: string, word: boolean) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && !last.word && !word) last.text += t;
    else out.push({ text: t, word });
  };
  if (lang === "en") {
    let at = 0;
    for (const m of text.matchAll(EN_WORD)) {
      push(text.slice(at, m.index), false);
      push(m[0], true);
      at = m.index! + m[0].length;
    }
    push(text.slice(at), false);
    return out;
  }
  const chars = [...text];
  let i = 0;
  while (i < chars.length) {
    if (!CJK.test(chars[i])) { push(chars[i], false); i++; continue; }
    let len = 0;
    for (let l = Math.min(MAX_WORD_LEN, chars.length - i); l >= 1; l--) {
      const cand = chars.slice(i, i + l);
      if (cand.every((c) => CJK.test(c)) && known.has(cand.join(""))) { len = l; break; }
    }
    if (len) { push(chars.slice(i, i + len).join(""), true); i += len; }
    else { push(chars[i], false); i++; }
  }
  return out;
}

/** Which of the candidate keys are dictionary headwords or variant forms (Chinese). Chunked for SQLite's variable limit. */
export async function knownHeadwords(content: SQLiteDatabase, keys: Set<string>): Promise<Set<string>> {
  const all = [...keys];
  const found = new Set<string>();
  for (let i = 0; i < all.length; i += 400) {
    const chunk = all.slice(i, i + 400);
    const ph = chunk.map(() => "?").join(",");
    for (const sql of [
      `SELECT lookup_key AS k FROM lexeme WHERE language_code = 'zh' AND lookup_key IN (${ph})`,
      `SELECT lookup_key AS k FROM form WHERE lookup_key IN (${ph})`,
    ])
      for (const r of await content.getAllAsync<{ k: string }>(sql, chunk)) found.add(r.k);
  }
  return found;
}

export type ReaderText = { id: string; language_code: Lang; title: string; body: string; created_at_utc: string };
export class ReaderError extends Error {}

export async function addText(db: SQLiteDatabase, lang: Lang, title: string, body: string, now = new Date()): Promise<string> {
  const b = body.replace(/\r\n?/g, "\n").trim();
  if (!b) throw new ReaderError("Paste some text first");
  if ([...b].length > MAX_BODY) throw new ReaderError(`Texts can be up to ${MAX_BODY.toLocaleString("en-US")} characters`);
  const t = title.trim().slice(0, MAX_TITLE) || [...b.split("\n")[0]].slice(0, 30).join("");
  const id = uuid4();
  await db.runAsync("INSERT INTO reader_text(id, language_code, title, body, created_at_utc) VALUES (?,?,?,?,?)", [id, lang, t, b, now.toISOString()]);
  return id;
}
export const listTexts = (db: SQLiteDatabase, lang: Lang) =>
  db.getAllAsync<ReaderText>("SELECT id, language_code, title, '' AS body, created_at_utc FROM reader_text WHERE language_code = ? ORDER BY created_at_utc DESC", [lang]);
export const getText = (db: SQLiteDatabase, id: string) =>
  db.getFirstAsync<ReaderText>("SELECT id, language_code, title, body, created_at_utc FROM reader_text WHERE id = ?", [id]);
export const deleteText = async (db: SQLiteDatabase, id: string) => { await db.runAsync("DELETE FROM reader_text WHERE id = ?", [id]); };
