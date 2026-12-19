// Content discovery and guided-lesson planning over the installed dictionary pack (read-only).
// Honest by construction: every item shows only what the pack holds (levels and glosses carry their source);
// nothing is generated. Ordering rules are explicit and returned to the UI so it can say how a lesson was chosen.
import type { SQLiteDatabase } from "expo-sqlite";

export type Lang = "en" | "zh";
export const EN_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type EnLevel = (typeof EN_LEVELS)[number];

export type LessonItem = {
  lexemeId: string;
  lang: Lang;
  lemma: string;
  pos: string | null;
  readings: string[]; // pinyin-marked (zh only; the pack has no English pronunciations)
  glosses: string[]; // verified glosses from the pack; empty when the pack has none (English today)
  definitions: string[]; // English definitions of English words (sense.definition, e.g. Open English WordNet); NOT translations, kept apart from glosses
  level: { scale: string; label: string } | null; // as stored, e.g. CEFR-J A1 or CEFR-J-Octanove C1
  origin: string; // where this item came from, shown to the learner
};
export type LessonSource =
  | { kind: "level"; level: EnLevel }
  | { kind: "ids"; ids: string[]; origin: string }; // e.g. members of an approved learning-pack lesson
export type Lesson = { lang: Lang; source: LessonSource; items: LessonItem[]; orderNote: string };

const ph = (n: number) => Array(n).fill("?").join(",");
const CHUNK = 400;
async function inChunks<T>(ids: string[], run: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await run(ids.slice(i, i + CHUNK))));
  return out;
}

/** 32-bit FNV-1a: a stable, dependency-free ordering key (same on every device and run). */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** CC-CEDICT entries that only point elsewhere or name a person. Rule is on the source's own gloss text. */
const NOISE = /^(surname\b|variant of\b|old variant of\b|erhua variant of\b|archaic variant of\b|Japanese variant of\b|abbr\. for\b|see\b|also written\b)/i;
export const isNoiseGloss = (text: string): boolean => NOISE.test(text.trim());

export async function savedRefs(user: SQLiteDatabase, lang: Lang): Promise<Set<string>> {
  const rows = await user.getAllAsync<{ content_ref: string }>("SELECT content_ref FROM saved_word WHERE language_code = ?", [lang]);
  return new Set(rows.map((r) => r.content_ref));
}

export async function levelCounts(content: SQLiteDatabase): Promise<Record<EnLevel, { count: number; scale: string }>> {
  const rows = await content.getAllAsync<{ scale: string; level_label: string; n: number }>(
    `SELECT a.scale AS scale, a.level_label AS level_label, COUNT(DISTINCT a.lexeme_id) AS n
       FROM level_assignment a JOIN lexeme l ON l.id = a.lexeme_id
      WHERE l.language_code = 'en' GROUP BY a.scale, a.level_label`,
  );
  const out = {} as Record<EnLevel, { count: number; scale: string }>;
  for (const lv of EN_LEVELS) out[lv] = { count: 0, scale: "" };
  for (const r of rows) if ((EN_LEVELS as readonly string[]).includes(r.level_label)) out[r.level_label as EnLevel] = { count: r.n, scale: r.scale };
  return out;
}

type Row = { id: string; lemma: string; pos: string | null };
async function enIdsAtLevel(content: SQLiteDatabase, level: EnLevel, pos?: string): Promise<Row[]> {
  return content.getAllAsync<Row>(
    `SELECT DISTINCT l.id AS id, l.lemma AS lemma, l.part_of_speech AS pos
       FROM level_assignment a JOIN lexeme l ON l.id = a.lexeme_id
      WHERE l.language_code = 'en' AND a.level_label = ? ${pos ? "AND l.part_of_speech = ?" : ""}`,
    pos ? [level, pos] : [level],
  );
}
const byLemma = (a: Row, b: Row) => a.lemma.localeCompare(b.lemma, "en", { sensitivity: "base" }) || (a.id < b.id ? -1 : 1);

export type Page<T> = { items: T[]; next: string | null };

/** English browse: alphabetical within a level (the only order the data supports). Cursor = index into the stable order. */
export async function browseEnglish(content: SQLiteDatabase, o: { level: EnLevel; pos?: string; after?: string | null; limit: number }): Promise<Page<{ id: string; lemma: string; pos: string | null }>> {
  const all = (await enIdsAtLevel(content, o.level, o.pos)).sort(byLemma);
  const start = o.after ? all.findIndex((r) => r.id === o.after) + 1 : 0;
  const slice = all.slice(start, start + o.limit);
  return { items: slice, next: start + o.limit < all.length ? slice[slice.length - 1].id : null };
}
export async function englishPosAtLevel(content: SQLiteDatabase, level: EnLevel): Promise<{ pos: string; n: number }[]> {
  return content.getAllAsync(
    `SELECT l.part_of_speech AS pos, COUNT(DISTINCT l.id) AS n FROM level_assignment a JOIN lexeme l ON l.id = a.lexeme_id
      WHERE l.language_code = 'en' AND a.level_label = ? AND l.part_of_speech IS NOT NULL GROUP BY 1 ORDER BY n DESC, pos`,
    [level],
  );
}

type ZhRow = { id: string; lemma: string; key: string };
async function zhIdsByInitial(content: SQLiteDatabase, initial: string): Promise<ZhRow[]> {
  const ch = initial.toLowerCase();
  if (!/^[a-z]$/.test(ch)) return [];
  const next = String.fromCharCode(ch.charCodeAt(0) + 1);
  return content.getAllAsync<ZhRow>(
    `SELECT l.id AS id, l.lemma AS lemma, lower(p.value) AS key
       FROM pronunciation p JOIN lexeme l ON l.id = p.lexeme_id
      WHERE p.type = 'pinyin-numbered' AND l.language_code = 'zh'
        AND ((p.value >= ? AND p.value < ?) OR (p.value >= ? AND p.value < ?))`,
    [ch, next, ch.toUpperCase(), next.toUpperCase()],
  );
}
const zhOrder = (a: ZhRow, b: ZhRow) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.id < b.id ? -1 : 1);

async function glossesFor(content: SQLiteDatabase, ids: string[]): Promise<Map<string, string[]>> {
  const rows = await inChunks(ids, (c) =>
    content.getAllAsync<{ lexeme_id: string; text: string }>(
      `SELECT s.lexeme_id AS lexeme_id, g.text AS text FROM sense s JOIN gloss g ON g.sense_id = s.id
        WHERE s.lexeme_id IN (${ph(c.length)}) AND g.quality IN ('source','verified') ORDER BY s.source_sense_key, g.id`, c));
  const m = new Map<string, string[]>();
  for (const r of rows) (m.get(r.lexeme_id) ?? m.set(r.lexeme_id, []).get(r.lexeme_id)!).push(r.text);
  return m;
}
/** English definitions per lexeme in source sense order. They live in sense.definition, never in gloss (translations). */
export async function definitionsFor(content: SQLiteDatabase, ids: string[]): Promise<Map<string, string[]>> {
  const rows = await inChunks(ids, (c) =>
    content.getAllAsync<{ lexeme_id: string; definition: string }>(
      `SELECT lexeme_id, definition FROM sense WHERE lexeme_id IN (${ph(c.length)}) AND definition_language = 'en' AND definition IS NOT NULL AND definition <> '' ORDER BY source_sense_key`, c));
  const m = new Map<string, string[]>();
  for (const r of rows) (m.get(r.lexeme_id) ?? m.set(r.lexeme_id, []).get(r.lexeme_id)!).push(r.definition);
  return m;
}
/** A Chinese entry is "noise" when every gloss it has is a surname, variant, abbreviation or cross-reference. */
async function zhNoiseSet(content: SQLiteDatabase, ids: string[]): Promise<Set<string>> {
  const g = await glossesFor(content, ids);
  return new Set(ids.filter((id) => (g.get(id) ?? []).length > 0 && (g.get(id) ?? []).every(isNoiseGloss)));
}

/** Chinese browse by pinyin initial. Noise (surnames, variants, cross-references) is hidden unless showAll. Not sorted by difficulty. */
export async function browseChinese(content: SQLiteDatabase, o: { initial: string; showAll?: boolean; after?: string | null; limit: number }): Promise<Page<{ id: string; lemma: string; reading: string }>> {
  const all = (await zhIdsByInitial(content, o.initial)).sort(zhOrder);
  let i = o.after ? all.findIndex((r) => r.id === o.after) + 1 : 0;
  const out: { id: string; lemma: string; reading: string }[] = [];
  while (i < all.length && out.length < o.limit) {
    const chunk = all.slice(i, i + Math.max(o.limit, 50));
    const noise = o.showAll ? new Set<string>() : await zhNoiseSet(content, chunk.map((r) => r.id));
    for (const r of chunk) {
      i++;
      if (noise.has(r.id)) continue;
      out.push({ id: r.id, lemma: r.lemma, reading: r.key });
      if (out.length >= o.limit) break;
    }
  }
  return { items: out, next: i < all.length && out.length ? out[out.length - 1].id : null };
}

/** Add lemma, POS, readings, verified glosses and the stored level to bare ids. Order of `ids` is kept; unknown ids are dropped. */
export async function hydrate(content: SQLiteDatabase, ids: string[], origin: string): Promise<LessonItem[]> {
  const lex = await inChunks(ids, (c) =>
    content.getAllAsync<{ id: string; language_code: Lang; lemma: string; part_of_speech: string | null }>(
      `SELECT id, language_code, lemma, part_of_speech FROM lexeme WHERE id IN (${ph(c.length)})`, c));
  const prons = await inChunks(ids, (c) =>
    content.getAllAsync<{ lexeme_id: string; value: string }>(
      `SELECT lexeme_id, value FROM pronunciation WHERE type = 'pinyin-marked' AND lexeme_id IN (${ph(c.length)})`, c));
  const lv = await inChunks(ids, (c) =>
    content.getAllAsync<{ lexeme_id: string; scale: string; level_label: string }>(
      `SELECT lexeme_id, scale, level_label FROM level_assignment WHERE lexeme_id IN (${ph(c.length)}) ORDER BY scale, level_label`, c));
  const gl = await glossesFor(content, ids);
  const defs = await definitionsFor(content, ids);
  const byId = new Map(lex.map((l) => [l.id, l]));
  return ids.filter((id) => byId.has(id)).map((id) => {
    const l = byId.get(id)!;
    const level = lv.find((x) => x.lexeme_id === id);
    return {
      lexemeId: id, lang: l.language_code, lemma: l.lemma, pos: l.part_of_speech && l.part_of_speech !== "unknown" ? l.part_of_speech : null,
      readings: [...new Set(prons.filter((p) => p.lexeme_id === id).map((p) => p.value))].slice(0, 2),
      glosses: (gl.get(id) ?? []).filter((t) => l.language_code !== "zh" || !isNoiseGloss(t)).slice(0, 3),
      definitions: (defs.get(id) ?? []).slice(0, 2),
      level: level ? { scale: level.scale, label: level.level_label } : null,
      origin,
    };
  });
}

/**
 * Plan one lesson of up to `count` words the learner has not saved yet.
 *  - level (English): stable hash order of the lexeme id, so a lesson is reproducible and not "most useful first".
 *  - ids: words the learner picked (Chinese has no level or frequency data, so it never gets an automatic "next words" list;
 *    shortest-first was tried against the real pack and surfaced rare characters, so it was rejected) or an approved pack lesson.
 */
export async function planLesson(content: SQLiteDatabase, user: SQLiteDatabase, o: { lang: Lang; source: LessonSource; count: number }): Promise<Lesson> {
  const saved = await savedRefs(user, o.lang);
  const src = o.source;
  if (src.kind === "level") {
    if (o.lang !== "en") throw new Error("Levels are only available for English");
    const rows = (await enIdsAtLevel(content, src.level)).filter((r) => !saved.has(r.id));
    rows.sort((a, b) => fnv1a(a.id) - fnv1a(b.id) || (a.id < b.id ? -1 : 1));
    const items = await hydrate(content, rows.slice(0, o.count).map((r) => r.id), `CEFR ${src.level}`);
    return { lang: o.lang, source: src, items, orderNote: `Words from level ${src.level}, in a fixed pseudo-random order. Not sorted by usefulness. English definitions are WordNet senses in WordNet order; they are not matched to the CEFR-J sense of the word.` };
  }
  const ids = src.ids.filter((id) => !saved.has(id)).slice(0, o.count);
  return { lang: o.lang, source: src, items: await hydrate(content, ids, src.origin), orderNote: "In the order of the approved lesson." };
}

/** Saved words per English level (verified counts), for the Home progress card. */
export async function englishLevelProgress(content: SQLiteDatabase, user: SQLiteDatabase): Promise<Record<EnLevel, { saved: number; total: number }>> {
  const saved = await savedRefs(user, "en");
  const out = {} as Record<EnLevel, { saved: number; total: number }>;
  for (const lv of EN_LEVELS) {
    const ids = (await enIdsAtLevel(content, lv)).map((r) => r.id);
    out[lv] = { total: ids.length, saved: ids.filter((id) => saved.has(id)).length };
  }
  return out;
}

/** Which exercise fits an item without inventing anything: reveal-and-grade when a verified gloss exists, otherwise spelling recall. */
export type ExerciseKind = "reveal" | "spell";
export const exerciseFor = (item: LessonItem): ExerciseKind => (item.glosses.length || (item.definitions ?? []).length ? "reveal" : "spell");
export function checkSpelling(answer: string, lemma: string): boolean {
  const n = (s: string) => s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  return n(answer) === n(lemma);
}
