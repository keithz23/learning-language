// Turning a text (pasted or imported from a .txt file) into vocabulary the learner can study.
// Foundation for Reading & Immersion: decoding, dictionary resolution and ranking are separate, pure-ish steps.
// No generated content: a word is offered only if the dictionary has it; no word is ever guessed or lemmatized by rule.
import type { SQLiteDatabase } from "expo-sqlite";
import { candidateKeys, knownHeadwords, MAX_BODY, tokenize } from "./reader.ts";
import { isNoiseGloss, savedRefs, type Lang } from "./learn.ts";

export const MAX_TXT_BYTES = 400_000; // generous for 30,000 characters of CJK (3 bytes each) plus slack
export class TextImportError extends Error {}

/** Decode a .txt file. UTF-8 only (BOM tolerated); anything else is refused rather than shown as garbage. */
export function decodeTxt(bytes: Uint8Array): string {
  if (bytes.length === 0) throw new TextImportError("The file is empty.");
  if (bytes.length > MAX_TXT_BYTES) throw new TextImportError(`The file is larger than ${Math.round(MAX_TXT_BYTES / 1000)} KB. Split it into smaller texts.`);
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) throw new TextImportError("UTF-16 files are not supported. Save the file as UTF-8 text.");
  let s: string;
  try { s = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new TextImportError("This file is not valid UTF-8 text (for example Big5 or GBK). Re-save it as UTF-8."); }
  s = s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (s.includes("\u0000")) throw new TextImportError("This looks like a binary file, not text.");
  if (!s.trim()) throw new TextImportError("The file has no text.");
  if ([...s].length > MAX_BODY) throw new TextImportError(`Texts can be up to ${MAX_BODY.toLocaleString("en-US")} characters; this one has ${[...s].length.toLocaleString("en-US")}.`);
  return s;
}
/** Title from the file name: drop the extension. */
export const titleFromFileName = (name: string): string => name.replace(/\.txt$/i, "").trim();

export type VocabItem = { lexemeId: string; surface: string; count: number; firstAt: number };
const CHUNK = 400;
const ph = (n: number) => Array(n).fill("?").join(",");

/** Map lookup keys to lexeme ids of one language through headwords and variant forms. */
export async function resolveKeys(content: SQLiteDatabase, lang: Lang, keys: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, Set<string>>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const c = keys.slice(i, i + CHUNK);
    const rows = [
      ...(await content.getAllAsync<{ k: string; id: string }>(`SELECT lookup_key AS k, id FROM lexeme WHERE language_code = ? AND lookup_key IN (${ph(c.length)})`, [lang, ...c])),
      ...(await content.getAllAsync<{ k: string; id: string }>(
        `SELECT f.lookup_key AS k, f.lexeme_id AS id FROM form f JOIN lexeme l ON l.id = f.lexeme_id WHERE l.language_code = ? AND f.lookup_key IN (${ph(c.length)})`, [lang, ...c])),
    ];
    for (const r of rows) (out.get(r.k) ?? out.set(r.k, new Set()).get(r.k)!).add(r.id);
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

/**
 * Dictionary words found in `text` that the learner has not saved yet, most frequent first (ties: order of appearance).
 * English matches headwords and listed variants only (no stemming), Chinese uses longest match and also matches
 * Simplified variants. Entries that are only surnames, variants or cross-references are dropped.
 */
export async function extractVocabulary(content: SQLiteDatabase, user: SQLiteDatabase, text: string, lang: Lang, o: { limit?: number } = {}): Promise<{ items: VocabItem[]; totalWords: number; unknownWords: number }> {
  const known = lang === "zh" ? await knownHeadwords(content, candidateKeys(text)) : new Set<string>();
  const counts = new Map<string, { n: number; first: number }>();
  let total = 0, at = 0;
  for (const t of tokenize(text, lang, known)) {
    if (!t.word) continue;
    total++;
    const k = lang === "en" ? t.text.normalize("NFC").toLowerCase() : t.text;
    const e = counts.get(k);
    if (e) e.n++; else counts.set(k, { n: 1, first: at });
    at++;
  }
  const keyIds = await resolveKeys(content, lang, [...counts.keys()]);
  const saved = await savedRefs(user, lang);
  const byId = new Map<string, VocabItem>();
  for (const [k, ids] of keyIds) {
    const c = counts.get(k)!;
    for (const id of ids) {
      if (saved.has(id)) continue;
      const prev = byId.get(id);
      if (prev) { prev.count += c.n; prev.firstAt = Math.min(prev.firstAt, c.first); } else byId.set(id, { lexemeId: id, surface: k, count: c.n, firstAt: c.first });
    }
  }
  let items = [...byId.values()];
  if (lang === "zh" && items.length) {
    const ids = items.map((x) => x.lexemeId), noise = new Set<string>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const c = ids.slice(i, i + CHUNK);
      const rows = await content.getAllAsync<{ lexeme_id: string; text: string }>(
        `SELECT s.lexeme_id, g.text FROM sense s JOIN gloss g ON g.sense_id = s.id WHERE s.lexeme_id IN (${ph(c.length)}) AND g.quality IN ('source','verified')`, c);
      const g = new Map<string, string[]>();
      for (const r of rows) (g.get(r.lexeme_id) ?? g.set(r.lexeme_id, []).get(r.lexeme_id)!).push(r.text);
      for (const id of c) if ((g.get(id) ?? []).length && g.get(id)!.every(isNoiseGloss)) noise.add(id);
    }
    items = items.filter((x) => !noise.has(x.lexemeId));
  }
  items.sort((a, b) => b.count - a.count || a.firstAt - b.firstAt || (a.lexemeId < b.lexemeId ? -1 : 1));
  const matchedSurfaces = new Set([...keyIds.keys()]);
  const unknown = [...counts.entries()].filter(([k]) => !matchedSurfaces.has(k)).reduce((n, [, v]) => n + v.n, 0);
  return { items: items.slice(0, o.limit ?? 200), totalWords: total, unknownWords: unknown };
}
