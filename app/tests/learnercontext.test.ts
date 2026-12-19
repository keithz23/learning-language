import test from "node:test";
import assert from "node:assert/strict";
import { userDb } from "./fixtures.ts";
import { learnerContext, LEARNER_CONTEXT_VERSION } from "../src/lib/learnerContext.ts";
import { finishPractice, recordAttempt } from "../src/lib/grammarProgress.ts";

const NOW = new Date("2026-12-21T09:00:00Z");
test("learner context is a versioned, per-language snapshot of existing evidence (no model, no network)", async () => {
  const { db } = (await userDb()) as any;
  await finishPractice(db, { lang: "en", conceptId: "c1", conceptKey: "en.c1", answers: Array(5).fill({ correct: true, graded: "auto" }), lesson: true, now: NOW });
  await recordAttempt(db, { kind: "grammar", sourceId: "c1", key: "ex-1", lang: "en", conceptId: "c1", type: "fill", prompt: "I ____ a book.", outcome: { correct: false, graded: "auto", given: "has", expected: ["have"], category: "incorrect", explanationVi: "x", checklistVi: null } }, NOW);
  await recordAttempt(db, { kind: "grammar", sourceId: "z1", key: "ex-9", lang: "zh", conceptId: "z1", type: "fill", prompt: "我____書", outcome: { correct: false, graded: "auto", given: "沒", expected: ["有"], category: "incorrect", explanationVi: "x", checklistVi: null } }, NOW);
  const en = await learnerContext(db, "en", NOW);
  assert.equal(en.version, LEARNER_CONTEXT_VERSION);
  assert.equal(en.language, "en");
  assert.deepEqual(en.grammar.map((g) => [g.conceptId, g.completed]), [["c1", true]]);
  assert.deepEqual(en.mistakes.map((m) => [m.key, m.expected, m.conceptId]), [["ex:ex-1", ["have"], "c1"]]);
  const zh = await learnerContext(db, "zh", NOW);
  assert.deepEqual(zh.mistakes.map((m) => m.given), ["沒"]);
  assert.deepEqual(zh.grammar.map((g) => g.conceptId), ["z1"], "languages stay independent: no English concept appears");
  JSON.stringify(en); // plain data only
});
