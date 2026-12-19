import test from "node:test";
import assert from "node:assert/strict";
import { userDb } from "./fixtures.ts";
import * as X from "../src/lib/exercises.ts";
import * as S from "../src/lib/readingStats.ts";
import * as RS from "../src/lib/readingState.ts";
import { LATEST_USER_SCHEMA } from "../src/lib/migrate.ts";
import type { ReadingQuestion } from "../src/lib/readingPack.ts";

const Q = (o: Partial<ReadingQuestion>): ReadingQuestion => ({ ord: 0, kind: "mcq", prompt: "p ____", explanation: "because", sentenceOrd: 0, lexemeRef: null,
  choices: [{ text: "A", correct: true }, { text: "B", correct: false }, { text: "C", correct: false }], ...o });

test("schema is at least v7 and the v7 tables are additive", async () => {
  assert.ok(LATEST_USER_SCHEMA >= 7);
  const { db } = (await userDb()) as any;
  assert.deepEqual((await db.getAllAsync("PRAGMA table_info(quiz_result)")).map((c: any) => c.name), ["id", "source_id", "language_code", "correct", "total", "taken_at_utc"]);
  assert.equal((await db.getAllAsync("PRAGMA table_info(reading_event)")).length, 7);
});

test("grading: multiple choice, true/false, vocabulary in context", () => {
  for (const kind of ["mcq", "vocab"] as const) {
    const q = Q({ kind });
    assert.equal(X.grade(q, { choice: 0 }, "en").correct, true);
    assert.equal(X.grade(q, { choice: 1 }, "en").correct, false);
    assert.equal(X.grade(q, { choice: 9 }, "en").correct, false, "out of range is wrong, not a crash");
    assert.equal(X.grade(q, null, "en").correct, false);
    assert.equal(X.grade(q, { text: "A" }, "en").correct, false, "a typed answer to a choice question is not accepted");
  }
  const tf = Q({ kind: "tf", choices: [{ text: "True", correct: false }, { text: "False", correct: true }] });
  assert.deepEqual([X.grade(tf, { choice: 1 }, "en").correct, X.grade(tf, { choice: 0 }, "en").correct], [true, false]);
  const g = X.grade(Q({}), { choice: 2 }, "en");
  assert.deepEqual([g.given, g.expected, g.explanation], ["C", ["A"], "because"]);
});

test("grading cloze: accepted answers, case, spacing and trailing punctuation; Chinese is exact", () => {
  const cz = Q({ kind: "cloze", choices: [{ text: "school", correct: true }, { text: "the school", correct: true }] });
  for (const a of ["school", " School ", "SCHOOL.", "the  school", "school!"]) assert.ok(X.grade(cz, { text: a }, "en").correct, a);
  for (const a of ["schools", "", "   ", "skool"]) assert.ok(!X.grade(cz, { text: a }, "en").correct, a);
  assert.ok(!X.grade(cz, { choice: 0 }, "en").correct);
  const zq = Q({ kind: "cloze", prompt: "我喜歡我的____。", choices: [{ text: "學校", correct: true }] });
  assert.ok(X.grade(zq, { text: "學校。" }, "zh").correct);
  assert.ok(!X.grade(zq, { text: "学校" }, "zh").correct, "Simplified is not accepted for a Traditional answer");
});

test("malformed questions are not playable; well-formed ones are", () => {
  assert.ok(X.playable(Q({})));
  assert.ok(!X.playable(Q({ choices: [{ text: "A", correct: true }] })));
  assert.ok(!X.playable(Q({ choices: [{ text: "A", correct: true }, { text: "B", correct: true }] })));
  assert.ok(!X.playable(Q({ kind: "tf", choices: [{ text: "T", correct: true }, { text: "F", correct: false }, { text: "?", correct: false }] })));
  assert.ok(!X.playable(Q({ kind: "cloze", prompt: "no blank", choices: [{ text: "a", correct: true }] })));
  assert.ok(!X.playable(Q({ kind: "cloze", choices: [{ text: "a", correct: true }, { text: "b", correct: false }] })));
});

test("score and text; option order is a permutation, stable per seed, fixed for true/false", () => {
  assert.deepEqual(X.score([{ correct: true }, { correct: false }, { correct: true }]), { correct: 2, total: 3, pct: 67 });
  assert.deepEqual(X.score([]), { correct: 0, total: 0, pct: 0 });
  assert.equal(X.scoreText({ correct: 2, total: 3, pct: 67 }), "2 of 3 correct (67%)");
  const q = Q({});
  const a = X.optionOrder(q, 7), b = X.optionOrder(q, 7);
  assert.deepEqual(a, b);
  assert.deepEqual([...a].sort(), [0, 1, 2]);
  assert.ok([1, 2, 3, 4, 5, 6, 7, 8].some((s) => X.optionOrder(q, s).join() !== "0,1,2"), "some seed reorders");
  assert.deepEqual(X.optionOrder(Q({ kind: "tf", choices: [{ text: "T", correct: true }, { text: "F", correct: false }] }), 5), [0, 1]);
});

test("quiz results and analytics are per language and add up", async () => {
  const { db } = (await userDb()) as any;
  const t = (d: string) => new Date(`2026-12-${d}T10:00:00Z`);
  await X.saveQuizResult(db, "p1", "en", { correct: 3, total: 4, pct: 75 }, t("18"));
  await X.saveQuizResult(db, "p1", "en", { correct: 4, total: 4, pct: 100 }, t("19"));
  await X.saveQuizResult(db, "p9", "zh", { correct: 1, total: 4, pct: 25 }, t("19"));
  await X.saveQuizResult(db, "p1", "en", { correct: 0, total: 0, pct: 0 }, t("19")); // nothing answered: not stored
  assert.deepEqual(await X.lastQuiz(db, "p1"), { correct: 4, total: 4, pct: 100 });
  assert.equal(await X.lastQuiz(db, "none"), null);
  await RS.savePosition(db, "pack", "p1", "en", 5, 5, t("19"));
  await RS.savePosition(db, "pack", "p2", "en", 2, 5, t("19"));
  await RS.savePosition(db, "pack", "p9", "zh", 5, 5, t("19"));
  await RS.recordReadingSession(db, "pack", "p1", "en", t("19"), 600);
  await RS.recordReadingSession(db, "pack", "p9", "zh", t("19"), 90);
  for (const ref of ["a", "b", "a"]) await S.logEvent(db, "en", "lookup", ref, "pack", "p1", t("19"));
  await S.logEvent(db, "en", "save", "a", "pack", "p1", t("19"));
  await S.logEvent(db, "zh", "lookup", "z", "text", "x", t("19"));
  const en = await S.readingStats(db, "en");
  assert.deepEqual(en, { completed: 1, inProgress: 1, secondsRead: 600, sessions: 1, wordsLookedUp: 2, wordsSaved: 1, quizzes: 2, accuracy: 88 });
  const zh = await S.readingStats(db, "zh");
  assert.deepEqual(zh, { completed: 1, inProgress: 0, secondsRead: 90, sessions: 1, wordsLookedUp: 1, wordsSaved: 0, quizzes: 1, accuracy: 25 });
  const today = await S.readingStats(db, "en", t("19"));
  assert.equal(today.quizzes, 1); assert.equal(today.accuracy, 100);
  const empty = await S.readingStats(db, "en", new Date("2027-01-01"));
  assert.deepEqual([empty.quizzes, empty.accuracy, empty.secondsRead, empty.wordsLookedUp], [0, null, 0, 0]);
  assert.equal(S.minutesText(0), "0 min"); assert.equal(S.minutesText(20), "under 1 min"); assert.equal(S.minutesText(600), "10 min");
});
