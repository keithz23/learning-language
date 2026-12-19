// Curriculum packs (curriculum.sqlite): pure rules, types and progress logic (Phase 11). A curriculum pack holds STRUCTURE only; vocabulary, grammar,
// reading and audio stay in their own packs and are referenced by stable id. Platform glue is in curriculumPacks.ts, database writes in curriculumProgress.ts.
// Unit "completed" (every required activity done or knowingly skipped) is NOT mastery: mastery comes from grammar_state and the assessment, shown separately.
import { isSafeName } from "./logic.ts";

export const CURRICULUM_SCHEMA_VERSION = 1;
export const MAX_CURRICULUM_DB_BYTES = 64 * 1024 * 1024;
const KEYS = ["artifacts", "dictionaryPack", "fixture", "formatVersion", "grammarPack", "languages", "packId", "packKind", "packVersion", "readingPack", "redistributable", "schemaVersion"];
export class CurriculumPackError extends Error {}
type Ref = { packId: string; minPackVersion: string };
export type CurriculumManifest = {
  packId: string; packVersion: string; fixture: boolean; redistributable: boolean; languages: Array<"en" | "zh">;
  dictionaryPack: Ref; readingPack: Ref | null; grammarPack: Ref | null; artifact: { path: string; sha256: string; bytes: number };
};
const ref = (r: any) => r && typeof r.packId === "string" && typeof r.minPackVersion === "string";

export function parseCurriculumManifest(text: string): CurriculumManifest {
  let m: any;
  try { m = JSON.parse(text); } catch { throw new CurriculumPackError("manifest is not valid JSON"); }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new CurriculumPackError("manifest is not an object");
  const keys = Object.keys(m).sort();
  if (keys.join() !== KEYS.join()) throw new CurriculumPackError(`manifest keys are ${keys.join(",")}`);
  if (m.packKind !== "curriculum") throw new CurriculumPackError("not a curriculum pack");
  if (m.formatVersion !== 1 || m.schemaVersion !== CURRICULUM_SCHEMA_VERSION) throw new CurriculumPackError("unsupported pack version");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion)) throw new CurriculumPackError("unsafe pack id or version");
  if (typeof m.fixture !== "boolean" || typeof m.redistributable !== "boolean") throw new CurriculumPackError("fixture/redistributable must be booleans");
  if (!Array.isArray(m.languages) || m.languages.length === 0 || !m.languages.every((x: unknown) => x === "en" || x === "zh")) throw new CurriculumPackError("languages must be en and/or zh");
  if (!ref(m.dictionaryPack) || !(m.readingPack === null || ref(m.readingPack)) || !(m.grammarPack === null || ref(m.grammarPack))) throw new CurriculumPackError("bad pack references");
  const a = m.artifacts;
  if (!Array.isArray(a) || a.length !== 1 || a[0]?.path !== "curriculum.sqlite" || !/^[0-9a-f]{64}$/.test(a[0]?.sha256 ?? "") || !Number.isInteger(a[0]?.bytes) || a[0].bytes <= 0)
    throw new CurriculumPackError("a curriculum pack has exactly one artifact, curriculum.sqlite, with sha256 and bytes");
  if (a[0].bytes > MAX_CURRICULUM_DB_BYTES) throw new CurriculumPackError("database too large");
  return { packId: m.packId, packVersion: m.packVersion, fixture: m.fixture, redistributable: m.redistributable, languages: m.languages, dictionaryPack: m.dictionaryPack, readingPack: m.readingPack, grammarPack: m.grammarPack, artifact: a[0] };
}

export type Lang = "en" | "zh";
export type ActKind = "vocab" | "grammar" | "reading" | "listening" | "dictation" | "speaking" | "writing";
export type Activity = {
  id: string; lessonId: string; key: string; ord: number; kind: ActKind; titleVi: string; estMinutes: number; refId: string | null;
  payload: { prompt?: string; promptVi?: string; checklistVi?: string[]; modelExamples?: string[] }; words: Array<{ surface: string; lexemeRef: string }>;
};
export type LessonView = { id: string; key: string; title: string; titleVi: string; ord: number; activities: Activity[] };
export type AssessmentItem = { ord: number; kind: "exercise" | "self-check"; exerciseId: string | null; conceptId: string | null; promptVi: string | null };
export type UnitSummary = {
  id: string; key: string; slug: string; lang: Lang; title: string; titleVi: string; order: number; estMinutes: number; reviewStatus: "approved" | "preview";
  levelKey: string; levelLabel: string; levelTitleVi: string; levelOrder: number; pathKey: string; goalKey: string; prerequisites: string[]; packId: string; packVersion: string; fixture: boolean;
};
export type UnitDetail = UnitSummary & {
  objectives: string[]; criteria: string[]; noteLocal: string | null; generation: string; lessons: LessonView[]; assessment: { passPct: number; items: AssessmentItem[] };
};
export const safeStrings = (json: string): string[] => { try { const v = JSON.parse(json); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
export const safeObject = <T,>(json: string): T => { try { const v = JSON.parse(json); return (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as T; } catch { return {} as T; } };

/** One unit per id across installed packs: an approved copy beats a preview copy; otherwise the later pack version wins. */
export function dedupeUnits<T extends { id: string; reviewStatus: string; packVersion?: string }>(list: T[]): T[] {
  const best = new Map<string, T>();
  for (const c of list) {
    const o = best.get(c.id);
    const better = !o || (c.reviewStatus === "approved" && o.reviewStatus !== "approved") || (c.reviewStatus === o.reviewStatus && (c.packVersion ?? "") > (o.packVersion ?? ""));
    if (better) best.set(c.id, c);
  }
  return [...best.values()];
}
export const unitProvenance = (u: Pick<UnitSummary, "reviewStatus">): string =>
  u.reviewStatus === "approved" ? "Reviewed by a person." : "UNREVIEWED draft: written with AI assistance and not yet checked by a person. For testing only.";

// ---------------------------------------------------------------- progress (pure)
export type ActState = "done" | "skipped" | "todo";
/** Everything the progress rules read, gathered from existing history by curriculumProgress.ts. */
export type Signals = {
  grammarCompleted: Set<string>;     // concept ids with a finished lesson
  readDone: Set<string>;             // passage ids read to the end
  listenDone: Set<string>;           // passage ids listened to the end
  dictated: Set<string>;             // passage ids with at least one dictation attempt
  savedLexemes: Set<string>;         // lexeme ids the learner saved
  explicit: Map<string, "done" | "skipped">; // activity id -> marked by the learner
};
export const emptySignals = (): Signals => ({ grammarCompleted: new Set(), readDone: new Set(), listenDone: new Set(), dictated: new Set(), savedLexemes: new Set(), explicit: new Map() });
export const VOCAB_DONE_SHARE = 0.8;

export function activityState(a: Activity, s: Signals): ActState {
  const e = s.explicit.get(a.id);
  if (e) return e;
  switch (a.kind) {
    case "grammar": return a.refId && s.grammarCompleted.has(a.refId) ? "done" : "todo";
    case "reading": return a.refId && s.readDone.has(a.refId) ? "done" : "todo";
    case "listening": return a.refId && s.listenDone.has(a.refId) ? "done" : "todo";
    case "dictation": return a.refId && s.dictated.has(a.refId) ? "done" : "todo";
    case "vocab": return a.words.length > 0 && a.words.filter((w) => s.savedLexemes.has(w.lexemeRef)).length >= Math.ceil(a.words.length * VOCAB_DONE_SHARE) ? "done" : "todo";
    default: return "todo"; // speaking and writing are self-assessed: only an explicit mark counts
  }
}
export type AssessmentSummary = { attempts: number; bestPct: number | null; lastPct: number | null; passed: boolean };
export type UnitProgress = {
  states: Map<string, ActState>; done: number; skipped: number; total: number; minutesLeft: number; next: Activity | null;
  completed: boolean; assessment: AssessmentSummary; status: "not-started" | "in-progress" | "completed" | "passed"; weakConcepts: string[];
};
export const NO_ASSESSMENT: AssessmentSummary = { attempts: 0, bestPct: null, lastPct: null, passed: false };

/** `weak` = concept ids whose grammar mastery is "needs review" or whose last assessment answers were wrong: shown as "weak concepts", never hidden by completion. */
export function unitProgress(u: UnitDetail, s: Signals, assessment: AssessmentSummary = NO_ASSESSMENT, weak: Set<string> = new Set()): UnitProgress {
  const all = u.lessons.flatMap((l) => [...l.activities].sort((a, b) => a.ord - b.ord));
  const states = new Map(all.map((a) => [a.id, activityState(a, s)] as const));
  const todo = all.filter((a) => states.get(a.id) === "todo");
  const done = all.filter((a) => states.get(a.id) === "done").length, skipped = all.filter((a) => states.get(a.id) === "skipped").length;
  const completed = all.length > 0 && todo.length === 0;
  const concepts = [...new Set(all.filter((a) => a.kind === "grammar" && a.refId).map((a) => a.refId as string))];
  return {
    states, done, skipped, total: all.length, minutesLeft: todo.reduce((t, a) => t + a.estMinutes, 0), next: todo[0] ?? null, completed, assessment,
    status: assessment.passed ? "passed" : completed ? "completed" : done + skipped > 0 || assessment.attempts > 0 ? "in-progress" : "not-started",
    weakConcepts: concepts.filter((c) => weak.has(c)),
  };
}
export type PathPosition = { current: UnitSummary | null; continuing: boolean; blocked: boolean; finished: boolean };
/**
 * Where the learner is: a started-but-unfinished unit first, else the lowest-order unit not completed whose prerequisites are all completed (or the learner
 * skipped past them). `blocked` = units remain but none is unlocked. Prerequisites that are not installed never block. Never forces repeating completed units.
 */
export function pathPosition(units: UnitSummary[], status: Map<string, UnitProgress["status"]>): PathPosition {
  const sorted = [...units].sort((a, b) => a.order - b.order || (a.key < b.key ? -1 : 1));
  const isDone = (id: string) => { const s = status.get(id); return s === "completed" || s === "passed"; };
  const started = sorted.find((u) => status.get(u.id) === "in-progress");
  if (started) return { current: started, continuing: true, blocked: false, finished: false };
  const todo = sorted.filter((u) => !isDone(u.id));
  if (todo.length === 0) return { current: null, continuing: false, blocked: false, finished: sorted.length > 0 };
  const ready = todo.find((u) => u.prerequisites.every((p) => isDone(p) || !units.some((x) => x.id === p)));
  return { current: ready ?? null, continuing: false, blocked: !ready, finished: false };
}
/** Prerequisite units of `u` that are not completed (installed ones only): a hint, never a lock. */
export const unmetUnitPrerequisites = (u: UnitSummary, all: UnitSummary[], status: Map<string, UnitProgress["status"]>): UnitSummary[] =>
  u.prerequisites.map((p) => all.find((x) => x.id === p)).filter((x): x is UnitSummary => !!x && !["completed", "passed"].includes(status.get(x.id) ?? ""));

/** Where an activity opens in the app. `pack` = the reading/audio pack id when known. */
export type Target = { path: string; params: Record<string, string> };
export function activityTarget(a: Activity, unitId: string, o: { passagePack?: (passageId: string) => string | undefined } = {}): Target {
  const pack = (id: string) => o.passagePack?.(id) ?? "";
  switch (a.kind) {
    case "grammar": return { path: "/grammar/[id]", params: { id: a.refId ?? "" } };
    case "reading": return { path: "/passage/[id]", params: { id: a.refId ?? "", pack: pack(a.refId ?? "") } };
    case "listening": return { path: "/listen/[id]", params: { id: a.refId ?? "", pack: pack(a.refId ?? ""), kind: "pack" } };
    case "dictation": return { path: "/dictation", params: { id: a.refId ?? "", pack: pack(a.refId ?? ""), kind: "pack" } };
    case "vocab": return { path: "/lesson", params: { kind: "picks", ids: a.words.map((w) => w.lexemeRef).join(",") } };
    default: return { path: "/unit-task/[id]", params: { id: a.id, unit: unitId } };
  }
}
/** Assessment score. Self-check items are never scored (they are the learner's own judgement); machine items are. */
export function assessmentResult(correct: number, total: number, passPct: number): { pct: number; passed: boolean } {
  const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
  return { pct, passed: total > 0 && pct >= passPct };
}
export function summarizeAttempts(rows: Array<{ pct: number; passed: boolean; at: string }>): AssessmentSummary {
  if (!rows.length) return NO_ASSESSMENT;
  const sorted = [...rows].sort((a, b) => (a.at < b.at ? -1 : 1));
  return { attempts: rows.length, bestPct: Math.max(...rows.map((r) => r.pct)), lastPct: sorted[sorted.length - 1].pct, passed: rows.some((r) => r.passed) };
}
