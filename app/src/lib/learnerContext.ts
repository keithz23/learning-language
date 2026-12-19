// Structured learner context for FUTURE AI features (Phase 12: grammar explanations, mistake analysis, writing feedback, adaptive recommendations, conversation).
// Phase 10 ships NO model and NO network: this is a pure, local, deterministic snapshot of evidence that already exists on the device, in a stable versioned shape.
// Nothing here is sent anywhere. A later feature must ask the user before any of it leaves the device, and must never add free text the learner did not write.
import type { SQLiteDatabase } from "expo-sqlite";
import { masteryAll } from "./grammarProgress.ts";
import { listMistakes } from "./mistakes.ts";

export const LEARNER_CONTEXT_VERSION = 1;
export type LearnerContext = {
  version: typeof LEARNER_CONTEXT_VERSION; language: "en" | "zh"; generatedAt: string;
  grammar: Array<{ conceptId: string; level: string; autoAnswers: number; recentPct: number | null; due: string | null; completed: boolean }>;
  mistakes: Array<{ key: string; skill: string; category: string; failures: number; attempts: number; status: string; conceptId: string | null; lexemeRef: string | null; given: string; expected: string[] }>;
};
export async function learnerContext(db: SQLiteDatabase, lang: "en" | "zh", now: Date, maxMistakes = 50): Promise<LearnerContext> {
  const [m, ms] = await Promise.all([masteryAll(db, lang, now), listMistakes(db, { lang, status: "open", limit: maxMistakes })]);
  return {
    version: LEARNER_CONTEXT_VERSION, language: lang, generatedAt: now.toISOString(),
    grammar: [...m].map(([conceptId, x]) => ({ conceptId, level: x.level, autoAnswers: x.answers, recentPct: x.pct, due: x.dueAt ? x.dueAt.toISOString() : null, completed: x.completed })).sort((a, b) => (a.conceptId < b.conceptId ? -1 : 1)),
    mistakes: ms.map((x) => ({ key: x.key, skill: x.skill, category: x.category, failures: x.attempts, attempts: x.total, status: x.status, conceptId: x.conceptId, lexemeRef: x.lexemeRef, given: x.given, expected: x.expected })),
  };
}
