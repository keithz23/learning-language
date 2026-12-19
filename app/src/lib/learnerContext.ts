// Structured learner context for FUTURE AI features (Phase 12: grammar explanations, mistake analysis, writing feedback, adaptive recommendations, conversation).
// Phase 10 ships NO model and NO network: this is a pure, local, deterministic snapshot of evidence that already exists on the device, in a stable versioned shape.
// Nothing here is sent anywhere. A later feature must ask the user before any of it leaves the device, and must never add free text the learner did not write.
import type { SQLiteDatabase } from "expo-sqlite";
import { masteryAll } from "./grammarProgress.ts";
import { listMistakes } from "./mistakes.ts";
import { budgetOf, type PlanPrefs } from "./plan.ts";
import { loadPlanPrefs } from "./planData.ts";

export const LEARNER_CONTEXT_VERSION = 2; // v2 (Phase 11): goals, curriculum progress, vocabulary/reading/listening evidence, available time, content availability
export type LearnerContext = {
  version: typeof LEARNER_CONTEXT_VERSION; language: "en" | "zh"; generatedAt: string;
  grammar: Array<{ conceptId: string; level: string; autoAnswers: number; recentPct: number | null; due: string | null; completed: boolean }>;
  goals: { minutesPerDay: number; priority: number; share: number; paused: boolean; targetDate: string | null; followsPath: boolean };
  curriculum: { unitsWithActivity: number; activitiesDone: number; activitiesSkipped: number; units: Array<{ unitKey: string; attempts: number; bestPct: number; lastPct: number; passed: boolean }> };
  vocabulary: { saved: number; reviews30d: number; good30d: number };
  reading: { completedPassages: number; quizzes: number; quizPct: number | null };
  listening: { completedPassages: number; dictationAttempts30d: number; dictationAvgPct: number | null };
  availability: { units: number; grammarLessons: number; passages: number };
  mistakes: Array<{ key: string; skill: string; category: string; failures: number; attempts: number; status: string; conceptId: string | null; lexemeRef: string | null; given: string; expected: string[] }>;
};
/** `content` = what is installed right now (the caller counts it: units, grammar lessons, passages of this language). Counts only; no content text. */
export async function learnerContext(db: SQLiteDatabase, lang: "en" | "zh", now: Date, maxMistakes = 50, content: { units: number; grammarLessons: number; passages: number } = { units: 0, grammarLessons: 0, passages: 0 }): Promise<LearnerContext> {
  const since = new Date(now.getTime() - 30 * 86400000).toISOString();
  const one = async <T,>(sql: string, args: unknown[]) => (await db.getFirstAsync<T>(sql, args as any)) as T;
  const [m, ms, prefs, marks, asm, saved, rev, quiz, rdone, ldone, dict] = await Promise.all([
    masteryAll(db, lang, now), listMistakes(db, { lang, status: "open", limit: maxMistakes }), loadPlanPrefs(db),
    db.getAllAsync<{ state: string; n: number; units: number }>("SELECT state, COUNT(*) AS n, COUNT(DISTINCT unit_id) AS units FROM curriculum_activity_state WHERE language_code = ? GROUP BY state", [lang]),
    db.getAllAsync<{ unit_key: string; correct: number; total: number; passed: number; taken_at_utc: string }>("SELECT unit_key, correct, total, passed, taken_at_utc FROM curriculum_assessment_attempt WHERE language_code = ? ORDER BY taken_at_utc", [lang]),
    one<{ n: number }>("SELECT COUNT(*) AS n FROM saved_word WHERE language_code = ?", [lang]),
    one<{ n: number; good: number | null }>("SELECT COUNT(*) AS n, SUM(CASE WHEN r.rating >= 3 THEN 1 ELSE 0 END) AS good FROM review_log r JOIN card c ON c.id = r.card_id WHERE c.language_code = ? AND r.undone_at_utc IS NULL AND r.reviewed_at_utc >= ?", [lang, since]),
    one<{ n: number; c: number | null; t: number | null }>("SELECT COUNT(*) AS n, SUM(correct) AS c, SUM(total) AS t FROM quiz_result WHERE language_code = ?", [lang]),
    one<{ n: number }>("SELECT COUNT(*) AS n FROM reading_state WHERE language_code = ? AND source_kind = 'pack' AND completed_at_utc IS NOT NULL", [lang]),
    one<{ n: number }>("SELECT COUNT(*) AS n FROM listening_state WHERE language_code = ? AND source_kind = 'pack' AND completed_at_utc IS NOT NULL", [lang]),
    one<{ n: number; a: number | null }>("SELECT COUNT(*) AS n, AVG(accuracy_pct) AS a FROM dictation_attempt WHERE language_code = ? AND at_utc >= ?", [lang, since]),
  ]);
  const byUnit = new Map<string, Array<{ pct: number; passed: boolean }>>();
  for (const a of asm) (byUnit.get(a.unit_key) ?? byUnit.set(a.unit_key, []).get(a.unit_key)!).push({ pct: Math.round((a.correct / a.total) * 100), passed: !!a.passed });
  const active = prefs.paused[lang] ? 0 : prefs.langs === "both" ? prefs.weights[lang] / ((prefs.paused.en ? 0 : prefs.weights.en) + (prefs.paused.zh ? 0 : prefs.weights.zh) || 1) : prefs.langs === lang ? 1 : 0;
  const budget = budgetOf(prefs as PlanPrefs);
  return {
    version: LEARNER_CONTEXT_VERSION, language: lang, generatedAt: now.toISOString(),
    goals: { minutesPerDay: budget, priority: prefs.weights[lang], share: Math.round(active * 100) / 100, paused: prefs.paused[lang], targetDate: prefs.target[lang], followsPath: prefs.path },
    curriculum: { unitsWithActivity: Math.max(0, ...marks.map((x) => x.units), byUnit.size), activitiesDone: marks.find((x) => x.state === "done")?.n ?? 0, activitiesSkipped: marks.find((x) => x.state === "skipped")?.n ?? 0,
      units: [...byUnit].map(([unitKey, l]) => ({ unitKey, attempts: l.length, bestPct: Math.max(...l.map((x) => x.pct)), lastPct: l[l.length - 1].pct, passed: l.some((x) => x.passed) })).sort((a, b) => (a.unitKey < b.unitKey ? -1 : 1)) },
    vocabulary: { saved: saved.n, reviews30d: rev.n, good30d: rev.good ?? 0 },
    reading: { completedPassages: rdone.n, quizzes: quiz.n, quizPct: quiz.t ? Math.round(((quiz.c ?? 0) / quiz.t) * 100) : null },
    listening: { completedPassages: ldone.n, dictationAttempts30d: dict.n, dictationAvgPct: dict.a === null ? null : Math.round(dict.a) },
    availability: content,
    grammar: [...m].map(([conceptId, x]) => ({ conceptId, level: x.level, autoAnswers: x.answers, recentPct: x.pct, due: x.dueAt ? x.dueAt.toISOString() : null, completed: x.completed })).sort((a, b) => (a.conceptId < b.conceptId ? -1 : 1)),
    mistakes: ms.map((x) => ({ key: x.key, skill: x.skill, category: x.category, failures: x.attempts, attempts: x.total, status: x.status, conceptId: x.conceptId, lexemeRef: x.lexemeRef, given: x.given, expected: x.expected })),
  };
}
