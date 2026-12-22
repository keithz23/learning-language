// Deterministic lookup of reference material by stable id or exact headword. No embeddings and no fuzzy matching: the same question always finds the same rows,
// and a reader can check why each one was chosen. `KnowledgeDeps` keeps it independent of how packs are opened.
import type { Detail, Hit } from "../contentDb.ts";
import type { Exercise } from "../exerciseEngine.ts";
import type { Concept } from "../grammarPack.ts";
import { dictionaryItem, exerciseItem, grammarItem, passageItem, unitItem, type RefItem } from "./context.ts";
import type { Lang } from "./types.ts";

export type KnowledgeDeps = {
  search(word: string): Promise<Hit[]>;
  detail(id: string): Promise<Detail | null>;
  concept(id: string): Promise<Concept | null>;
  passage(id: string): Promise<{ id: string; title: string; approved: boolean; sentences: string[] } | null>;
  exercise(id: string): Promise<{ exercise: Exercise; approved: boolean } | null>;
  unit(id: string): Promise<Parameters<typeof unitItem>[0] | null>;
};
export type KnowledgeQuery = { exerciseId?: string; conceptId?: string; passage?: { id: string; sentence?: number; transcript?: boolean }; lexemeIds?: string[]; words?: string[]; unitId?: string };
export const MAX_WORDS = 6, MAX_HOMOGRAPHS = 2;

/** Items in the order they matter: the exercise itself, its grammar concept, the passage, dictionary entries, the unit. `missing` = asked for but not installed. */
export async function retrieve(lang: Lang, q: KnowledgeQuery, d: KnowledgeDeps): Promise<{ items: RefItem[]; missing: string[] }> {
  const items: RefItem[] = [], missing: string[] = [];
  const add = <T,>(name: string, v: T | null, f: (v: T) => RefItem) => { if (v) items.push(f(v)); else missing.push(name); };
  if (q.exerciseId) add(`exercise:${q.exerciseId}`, await d.exercise(q.exerciseId), (v) => exerciseItem(v.exercise, v.approved));
  if (q.conceptId) add(`grammar:${q.conceptId}`, await d.concept(q.conceptId), grammarItem);
  if (q.passage) add(`${q.passage.transcript ? "transcript" : "reading"}:${q.passage.id}`, await d.passage(q.passage.id), (v) => passageItem({ ...v, around: q.passage!.sentence, transcript: q.passage!.transcript }));
  for (const id of (q.lexemeIds ?? []).slice(0, MAX_WORDS)) add(`dictionary:${id}`, await d.detail(id), dictionaryItem);
  for (const w of (q.words ?? []).map((x) => x.trim()).filter(Boolean).slice(0, MAX_WORDS)) {
    // exact headword or a listed form only; a pinyin match would pull in unrelated characters
    const hits = (await d.search(w)).filter((h) => h.lang === lang && h.matchedBy !== "pinyin"), exact = hits.filter((h) => h.matchedBy === "headword");
    const use = (exact.length ? exact : hits).slice(0, MAX_HOMOGRAPHS);
    if (!use.length) missing.push(`word:${w}`);
    for (const h of use) { const v = await d.detail(h.id); if (v) items.push(dictionaryItem(v)); }
  }
  if (q.unitId) add(`curriculum:${q.unitId}`, await d.unit(q.unitId), unitItem);
  return { items, missing };
}
