// Grammar packs (grammar.sqlite): pure rules and types. App-side gate with the same trust model as reading and audio packs: strict manifest,
// size and hash at install, schema/meta checks, and production packs may hold approved concepts only. Platform glue is in grammarPacks.ts.
import { isSafeName } from "./logic.ts";
import type { Exercise } from "./exerciseEngine.ts";

export const GRAMMAR_SCHEMA_VERSION = 1;
export const MAX_GRAMMAR_DB_BYTES = 64 * 1024 * 1024;
const KEYS = ["artifacts", "dictionaryPack", "fixture", "formatVersion", "languages", "packId", "packKind", "packVersion", "readingPack", "redistributable", "schemaVersion"];
export class GrammarPackError extends Error {}
export type GrammarManifest = {
  packId: string; packVersion: string; fixture: boolean; redistributable: boolean; languages: Array<"en" | "zh">;
  dictionaryPack: { packId: string; minPackVersion: string }; readingPack: { packId: string; minPackVersion: string } | null;
  artifact: { path: string; sha256: string; bytes: number };
};
const ref = (r: any) => r && typeof r.packId === "string" && typeof r.minPackVersion === "string";

export function parseGrammarManifest(text: string): GrammarManifest {
  let m: any;
  try { m = JSON.parse(text); } catch { throw new GrammarPackError("manifest is not valid JSON"); }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new GrammarPackError("manifest is not an object");
  const keys = Object.keys(m).sort();
  if (keys.join() !== KEYS.join()) throw new GrammarPackError(`manifest keys are ${keys.join(",")}`);
  if (m.packKind !== "grammar") throw new GrammarPackError("not a grammar pack");
  if (m.formatVersion !== 1 || m.schemaVersion !== GRAMMAR_SCHEMA_VERSION) throw new GrammarPackError("unsupported pack version");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion)) throw new GrammarPackError("unsafe pack id or version");
  if (typeof m.fixture !== "boolean" || typeof m.redistributable !== "boolean") throw new GrammarPackError("fixture/redistributable must be booleans");
  if (!Array.isArray(m.languages) || m.languages.length === 0 || !m.languages.every((x: unknown) => x === "en" || x === "zh")) throw new GrammarPackError("languages must be en and/or zh");
  if (!ref(m.dictionaryPack) || !(m.readingPack === null || ref(m.readingPack))) throw new GrammarPackError("bad dictionaryPack/readingPack");
  const a = m.artifacts;
  if (!Array.isArray(a) || a.length !== 1 || a[0]?.path !== "grammar.sqlite" || !/^[0-9a-f]{64}$/.test(a[0]?.sha256 ?? "") || !Number.isInteger(a[0]?.bytes) || a[0].bytes <= 0)
    throw new GrammarPackError("a grammar pack has exactly one artifact, grammar.sqlite, with sha256 and bytes");
  if (a[0].bytes > MAX_GRAMMAR_DB_BYTES) throw new GrammarPackError("database too large");
  return { packId: m.packId, packVersion: m.packVersion, fixture: m.fixture, redistributable: m.redistributable, languages: m.languages, dictionaryPack: m.dictionaryPack, readingPack: m.readingPack, artifact: a[0] };
}

export type ConceptSummary = {
  id: string; key: string; slug: string; lang: "en" | "zh"; title: string; titleVi: string; levelLabel: string; curationLabel: string; order: number; estMinutes: number;
  reviewStatus: "approved" | "preview"; prerequisites: string[]; exercises: number; packId: string; fixture: boolean;
};
export type Concept = ConceptSummary & {
  summaryVi: string; pattern: string; context: { text: string; vi: string }; objectives: string[]; rules: Array<{ vi: string; pattern?: string }>; exceptions: Array<{ vi: string; example?: string }>;
  noteLocal: string | null; examples: Array<{ text: string; vi: string; polarity: "positive" | "negative"; noteVi: string | null }>;
  mistakes: Array<{ wrong: string; right: string; whyVi: string; tag: string }>; exerciseList: Exercise[]; vocab: Array<{ surface: string; lexemeRef: string }>; passages: string[];
  generation: string;
};
export const safeList = <T,>(json: string, fallback: T[] = []): T[] => { try { const v = JSON.parse(json); return Array.isArray(v) ? (v as T[]) : fallback; } catch { return fallback; } };

/** One concept per id across installed packs: an approved copy beats a preview copy; otherwise the later pack version wins. */
export function dedupeConcepts<T extends { id: string; reviewStatus: string; packVersion?: string }>(list: T[]): T[] {
  const best = new Map<string, T>();
  for (const c of list) {
    const o = best.get(c.id);
    const better = !o || (c.reviewStatus === "approved" && o.reviewStatus !== "approved") || (c.reviewStatus === o.reviewStatus && (c.packVersion ?? "") > (o.packVersion ?? ""));
    if (better) best.set(c.id, c);
  }
  return [...best.values()];
}

export type ProgressView = { completed: boolean; opened: boolean };
/**
 * The next lesson to do in a language: an unfinished (opened) lesson first, then the lowest-order lesson not completed whose prerequisites are ALL completed.
 * `blocked` is true when lessons remain but none is unlocked (their prerequisites are not done and nothing is in progress).
 */
export function nextConcept(concepts: ConceptSummary[], progress: Map<string, ProgressView>): { next: ConceptSummary | null; continuing: boolean; blocked: boolean } {
  const sorted = [...concepts].sort((a, b) => a.order - b.order || (a.slug < b.slug ? -1 : 1));
  const open = sorted.find((c) => progress.get(c.id)?.opened && !progress.get(c.id)?.completed);
  if (open) return { next: open, continuing: true, blocked: false };
  const todo = sorted.filter((c) => !progress.get(c.id)?.completed);
  const ready = todo.find((c) => c.prerequisites.every((p) => progress.get(p)?.completed || !concepts.some((x) => x.id === p)));
  return { next: ready ?? null, continuing: false, blocked: !ready && todo.length > 0 };
}
/** Prerequisites of a concept that are not completed (installed ones only), for the "you may want to do these first" hint. Never blocks opening a lesson. */
export const unmetPrerequisites = (c: ConceptSummary, all: ConceptSummary[], progress: Map<string, ProgressView>): ConceptSummary[] =>
  c.prerequisites.map((p) => all.find((x) => x.id === p)).filter((x): x is ConceptSummary => !!x && !progress.get(x.id)?.completed);
/** Honest label for where a lesson came from, shown at the top of every lesson. */
export const provenanceText = (c: Pick<ConceptSummary, "reviewStatus" | "fixture">): string =>
  c.reviewStatus === "approved" ? "Reviewed by a person." : "UNREVIEWED draft: written with AI assistance and not yet checked by a person. For testing only.";
