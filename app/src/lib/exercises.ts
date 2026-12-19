// Reusable comprehension exercise model: grading, scoring and persistence. Questions come only from approved reading packs
// (see etl/reading.py); nothing is generated here. One exercise shape serves every question kind.
import type { SQLiteDatabase } from "expo-sqlite";
import { uuid4 } from "./logic.ts";
import type { Lang } from "./reader.ts";
import type { ReadingQuestion } from "./readingPack.ts";

export type Answer = { choice: number } | { text: string };
export type Graded = { ord: number; kind: ReadingQuestion["kind"]; correct: boolean; given: string | null; expected: string[]; explanation: string };

const norm = (s: string, lang: Lang) => s.normalize("NFC").trim().replace(/\s+/g, " ")[lang === "en" ? "toLowerCase" : "toString"]().replace(/[.,!?;:"'“”‘’。，！？；：「」]+$/u, "");
/** Is an exercise answerable (well formed)? A malformed question is skipped rather than shown broken. */
export function playable(q: ReadingQuestion): boolean {
  const ok = q.choices.filter((c) => c.correct).length;
  if (q.kind === "cloze") return q.choices.length >= 1 && ok === q.choices.length && q.prompt.includes("____");
  return q.choices.length >= 2 && ok === 1 && (q.kind !== "tf" || q.choices.length === 2);
}
export function grade(q: ReadingQuestion, a: Answer | null, lang: Lang): Graded {
  const expected = q.choices.filter((c) => c.correct).map((c) => c.text);
  let correct = false, given: string | null = null;
  if (a && "choice" in a) {
    const c = q.choices[a.choice];
    if (q.kind !== "cloze" && c) { given = c.text; correct = c.correct; }
  } else if (a && "text" in a && q.kind === "cloze") {
    given = a.text.trim() || null;
    correct = given !== null && expected.some((e) => norm(e, lang) === norm(given!, lang));
  }
  return { ord: q.ord, kind: q.kind, correct, given, expected, explanation: q.explanation };
}
export type Score = { correct: number; total: number; pct: number };
export const score = (g: { correct: boolean }[]): Score => {
  const correct = g.filter((x) => x.correct).length;
  return { correct, total: g.length, pct: g.length ? Math.round((correct / g.length) * 100) : 0 };
};
/** Plain-language result. Never a grade of the learner, only of this answer sheet. */
export const scoreText = (s: Score): string => `${s.correct} of ${s.total} correct (${s.pct}%)`;
/** Deterministic option order for a retake: mcq/vocab options are shuffled by a seed; true/false keeps its order. */
export function optionOrder(q: ReadingQuestion, seed: number): number[] {
  const idx = q.choices.map((_, i) => i);
  if (q.kind === "tf" || q.kind === "cloze") return idx;
  let x = (seed ^ (q.ord * 2654435761)) >>> 0 || 1;
  for (let i = idx.length - 1; i > 0; i--) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; const j = x % (i + 1); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return idx;
}

export async function saveQuizResult(db: SQLiteDatabase, passageId: string, lang: Lang, sc: Score, now = new Date()): Promise<void> {
  if (sc.total <= 0) return;
  await db.runAsync("INSERT INTO quiz_result(id, source_id, language_code, correct, total, taken_at_utc) VALUES (?,?,?,?,?,?)", [uuid4(), passageId, lang, sc.correct, sc.total, now.toISOString()]);
}
export async function lastQuiz(db: SQLiteDatabase, passageId: string): Promise<Score | null> {
  const r = await db.getFirstAsync<{ correct: number; total: number }>("SELECT correct, total FROM quiz_result WHERE source_id = ? ORDER BY taken_at_utc DESC, rowid DESC LIMIT 1", [passageId]);
  return r ? { correct: r.correct, total: r.total, pct: Math.round((r.correct / r.total) * 100) } : null;
}
