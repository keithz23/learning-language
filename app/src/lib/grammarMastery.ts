// Grammar mastery and review scheduling (Phase 10 slice E). Pure: no database, no clock (callers pass `now`).
//
// Scheduling policy. Grammar uses the SAME algorithm and version as vocabulary (ts-fsrs, default parameters, no fuzz) so nothing is invented,
// but on its own table (grammar_state / grammar_review_log) with a CONCEPT as the unit and one rating per practice set. Vocabulary cards,
// their review_log and their semantics are untouched. Due grammar concepts join the daily review queue as their own items (plan.ts).
//   rating from a practice set (machine-graded answers only): < 60% Again, 60-79% Hard, >= 80% Good. Easy is never assigned automatically:
//   deterministic evidence cannot show that something was effortless, so intervals cannot be inflated by a lucky set.
//   A set practised BEFORE the concept is due is extra practice: it updates "last practised" and the attempt history but does not reschedule.
//
// Mastery is evidence, not progress through a course. Lesson completion alone never moves a concept past "learning".
//   not-started        nothing opened, completed or attempted
//   learning           opened/attempted/completed, not enough evidence yet
//   needs-review       practised before AND (due now, or an unresolved repeated mistake, or the last 10 answers < 60% correct, or not practised for 30+ days)
//   practiced          lesson completed AND >= 8 machine-graded answers AND last 10 answers >= 70% correct
//   demonstrated       lesson completed AND >= 20 machine-graded answers on >= 3 different days AND last 10 >= 90% AND FSRS stability >= 21 days
//                      AND not due AND no unresolved repeated mistake
// Self-assessed answers are recorded but never count toward practised/demonstrated.
import { createEmptyCard, fsrs } from "ts-fsrs";
import type { Grade } from "ts-fsrs";
import { decodeState, encodeState, SCHEDULER_VERSION } from "./cards.ts";

export const GRAMMAR_SCHEDULER = SCHEDULER_VERSION;
export type Level = "not-started" | "learning" | "needs-review" | "practiced" | "demonstrated";
export const LEVELS: readonly Level[] = ["not-started", "learning", "needs-review", "practiced", "demonstrated"];
export const LEVEL_TEXT: Record<Level, string> = {
  "not-started": "Not started", learning: "Learning", "needs-review": "Needs review", practiced: "Practiced", demonstrated: "Demonstrated mastery",
};
export const THRESHOLDS = { practicedAnswers: 8, practicedPct: 70, demoAnswers: 20, demoDays: 3, demoPct: 90, demoStabilityDays: 21, weakPct: 60, staleDays: 30, window: 10 } as const;

const scheduler = fsrs({ enable_short_term: false }); // same algorithm and parameters as vocabulary, but whole-day intervals: a concept is not a flashcard with learning steps

export type Rating = 1 | 2 | 3;
/** Rating of one practice set from its machine-graded answers. Null when nothing machine-graded was answered. */
export function ratingFor(correct: number, total: number): Rating | null {
  if (total <= 0) return null;
  const p = (correct / total) * 100;
  return p < THRESHOLDS.weakPct ? 1 : p < 80 ? 2 : 3;
}

export type Sched = { stateJson: string; due: Date; stability: number };
export function firstSchedule(now: Date): Sched {
  const c = createEmptyCard(now);
  return { stateJson: encodeState(c), due: c.due, stability: c.stability };
}
/** Apply one rating to a stored state (or start from a new card). Returns the next state and due time. */
export function rate(stateJson: string | null, rating: Rating, now: Date): Sched & { previousJson: string | null } {
  const card = stateJson ? decodeState(stateJson) : createEmptyCard(now);
  const next = scheduler.next(card, now, rating as Grade).card;
  return { stateJson: encodeState(next), due: next.due, stability: next.stability, previousJson: stateJson };
}
export function stabilityOf(stateJson: string | null): number | null {
  if (!stateJson) return null;
  try { return decodeState(stateJson).stability; } catch { return null; }
}

export type AttemptEv = { at: Date; correct: boolean; graded: "auto" | "self" };
export type Evidence = {
  openedAt: Date | null;
  completedAt: Date | null;
  lastPracticedAt: Date | null;
  dueAt: Date | null;
  stabilityDays: number | null;
  attempts: AttemptEv[]; // chronological
  unresolvedRepeats: number; // exercises of this concept failed 2+ times whose latest answer is still wrong
};
export const emptyEvidence = (): Evidence => ({ openedAt: null, completedAt: null, lastPracticedAt: null, dueAt: null, stabilityDays: null, attempts: [], unresolvedRepeats: 0 });

const DAY = 86400000;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

export function recentAccuracy(attempts: AttemptEv[]): { pct: number; n: number } | null {
  const auto = attempts.filter((a) => a.graded === "auto").slice(-THRESHOLDS.window);
  if (auto.length === 0) return null;
  return { pct: (auto.filter((a) => a.correct).length / auto.length) * 100, n: auto.length };
}

export type Mastery = { level: Level; reason: string; answers: number; pct: number | null };
export function masteryOf(ev: Evidence, now: Date): Mastery {
  const auto = ev.attempts.filter((a) => a.graded === "auto");
  const recent = recentAccuracy(ev.attempts);
  const pct = recent ? Math.round(recent.pct) : null;
  const base = { answers: auto.length, pct };
  const touched = ev.openedAt || ev.completedAt || ev.attempts.length > 0;
  if (!touched) return { level: "not-started", reason: "No lesson opened and no exercise answered.", ...base };
  const practisedBefore = ev.lastPracticedAt !== null || auto.length > 0;
  if (practisedBefore) {
    if (ev.dueAt && ev.dueAt.getTime() <= now.getTime()) return { level: "needs-review", reason: "A review is due.", ...base };
    if (ev.unresolvedRepeats > 0) return { level: "needs-review", reason: `${ev.unresolvedRepeats} repeated mistake${ev.unresolvedRepeats === 1 ? "" : "s"} not yet answered correctly.`, ...base };
    if (recent && recent.n >= 3 && recent.pct < THRESHOLDS.weakPct) return { level: "needs-review", reason: `Only ${pct}% of the last ${recent.n} answers were correct.`, ...base };
    const last = ev.lastPracticedAt ?? (auto.length ? auto[auto.length - 1].at : null);
    if (last && now.getTime() - last.getTime() > THRESHOLDS.staleDays * DAY) return { level: "needs-review", reason: `Not practised for over ${THRESHOLDS.staleDays} days.`, ...base };
  }
  if (ev.completedAt && recent) {
    const days = new Set(auto.map((a) => dayKey(a.at))).size;
    if (auto.length >= THRESHOLDS.demoAnswers && days >= THRESHOLDS.demoDays && recent.pct >= THRESHOLDS.demoPct && (ev.stabilityDays ?? 0) >= THRESHOLDS.demoStabilityDays)
      return { level: "demonstrated", reason: `${auto.length} answers over ${days} days, ${pct}% recently, long review interval.`, ...base };
    if (auto.length >= THRESHOLDS.practicedAnswers && recent.pct >= THRESHOLDS.practicedPct)
      return { level: "practiced", reason: `${auto.length} answers, ${pct}% of the last ${recent.n} correct.`, ...base };
  }
  const need = !ev.completedAt ? "Finish the lesson" : auto.length < THRESHOLDS.practicedAnswers ? `Answer ${THRESHOLDS.practicedAnswers - auto.length} more exercises` : "Recent answers are below 70%";
  return { level: "learning", reason: `${need} to move on.`, ...base };
}

/** Unresolved repeated mistakes among attempts, per exercise key: 2+ wrong answers and the latest answer is wrong. */
export function repeatedUnresolved(rows: Array<{ key: string; correct: boolean }>): number {
  const m = new Map<string, { wrong: number; lastOk: boolean }>();
  for (const r of rows) { const x = m.get(r.key) ?? { wrong: 0, lastOk: true }; if (!r.correct) x.wrong++; x.lastOk = r.correct; m.set(r.key, x); }
  let n = 0;
  for (const x of m.values()) if (x.wrong >= 2 && !x.lastOk) n++;
  return n;
}
