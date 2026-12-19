// Joins installed curriculum units with the learner's history into a path view and into plan evidence. Takes the unit loaders as arguments so it is testable
// without the file system; curriculumPacks.ts supplies them on the device.
import type { SQLiteDatabase } from "expo-sqlite";
import { activityTarget, pathPosition, unitProgress, type PathPosition, type UnitDetail, type UnitProgress, type UnitSummary } from "./curriculumPack.ts";
import { assessmentSummaries, loadSignals, weakConceptIds } from "./curriculumProgress.ts";
import type { CurActivity, CurEvidence } from "./plan.ts";

type Lang = "en" | "zh";
export type PathUnit = { summary: UnitSummary; detail: UnitDetail | null; progress: UnitProgress | null };
export type PathView = { units: PathUnit[]; position: PathPosition; missing: string[] };
export type Loaders = { units: UnitSummary[]; getUnit: (id: string) => Promise<UnitDetail | null> };

/** Everything the path screen and the plan need for one language. A unit whose detail cannot be read is listed with `progress: null` (missing content), never fatal. */
export async function loadPathView(db: SQLiteDatabase, lang: Lang, l: Loaders, now = new Date()): Promise<PathView> {
  const [signals, summaries, weak] = await Promise.all([loadSignals(db, lang, now), assessmentSummaries(db, lang), weakConceptIds(db, lang, now)]);
  const units: PathUnit[] = [];
  const missing: string[] = [];
  for (const s of l.units.filter((u) => u.lang === lang)) {
    const detail = await l.getUnit(s.id).catch(() => null);
    if (!detail) { missing.push(s.title); units.push({ summary: s, detail: null, progress: null }); continue; }
    units.push({ summary: s, detail, progress: unitProgress(detail, signals, summaries.get(s.id), weak) });
  }
  const status = new Map(units.filter((u) => u.progress).map((u) => [u.summary.id, u.progress!.status] as const));
  return { units, position: pathPosition(units.filter((u) => u.progress).map((u) => u.summary), status), missing };
}
export const NO_CURRICULUM: CurEvidence = { state: "none", unit: null, activities: [], remainingMinutes: 0, weakConcepts: 0 };

export function curriculumEvidence(view: PathView, o: { passagePack?: (passageId: string) => string | undefined } = {}): CurEvidence {
  const live = view.units.filter((u) => u.progress);
  if (live.length === 0) return NO_CURRICULUM;
  const remaining = live.reduce((t, u) => t + (u.progress!.completed ? 0 : u.progress!.minutesLeft), 0);
  const weakConcepts = live.reduce((t, u) => t + u.progress!.weakConcepts.length, 0);
  const cur = view.position.current && live.find((u) => u.summary.id === view.position.current!.id);
  if (!cur || !cur.progress || !cur.detail) return { ...NO_CURRICULUM, state: view.position.finished ? "finished" : view.position.blocked ? "blocked" : "none", remainingMinutes: remaining, weakConcepts };
  const p = cur.progress, d = cur.detail;
  const weak = new Set(p.weakConcepts);
  const todo = d.lessons.flatMap((l) => l.activities).filter((a) => p.states.get(a.id) === "todo").sort((a, b) => a.ord - b.ord);
  const activities: CurActivity[] = todo.map((a) => ({ id: a.id, kind: a.kind, title: a.titleVi || a.key, minutes: a.estMinutes, weak: a.kind === "grammar" && !!a.refId && weak.has(a.refId), done: false,
    target: activityTarget(a, d.id, { passagePack: o.passagePack }) }));
  return { state: "active", unit: { key: d.key, title: d.title, continuing: view.position.continuing, doneCount: p.done + p.skipped, total: p.total }, activities, remainingMinutes: remaining, weakConcepts };
}
