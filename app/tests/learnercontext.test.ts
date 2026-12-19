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

import { savePlanPrefs } from "../src/lib/planData.ts";
import { recordAssessment, markActivity } from "../src/lib/curriculumProgress.ts";
test("learner context v2 carries goals, curriculum progress, vocabulary/reading/listening evidence, time and availability; counts only, per language", async () => {
  const { db } = (await userDb()) as any;
  await savePlanPrefs(db, { minutes: 30, weights: { en: 3, zh: 1 }, target: { en: "2027-03-01", zh: null }, paused: { en: false, zh: false } });
  await recordAssessment(db, "en", { id: "u1", key: "en.intro" }, 3, 6, 70, ["c1"], NOW);
  await recordAssessment(db, "en", { id: "u1", key: "en.intro" }, 5, 6, 70, [], new Date(NOW.getTime() + 1000));
  await markActivity(db, "en", { id: "u1", key: "en.intro" }, { id: "a1", kind: "speaking" }, "done", null, NOW);
  await markActivity(db, "en", { id: "u1", key: "en.intro" }, { id: "a2", kind: "vocab" }, "skipped", null, NOW);
  await db.runAsync("INSERT INTO quiz_result(id,source_id,language_code,correct,total,taken_at_utc) VALUES('q1','p1','en',3,4,?)", [NOW.toISOString()]);
  await db.runAsync("INSERT INTO dictation_attempt(id,source_kind,source_id,sentence_ord,language_code,expected,answer,accuracy_pct,at_utc) VALUES('d1','pack','p1',0,'en','a','a',80,?)", [NOW.toISOString()]);
  const en = await learnerContext(db, "en", NOW, 50, { units: 5, grammarLessons: 15, passages: 10 });
  assert.deepEqual(en.goals, { minutesPerDay: 30, priority: 3, share: 0.75, paused: false, targetDate: "2027-03-01", followsPath: true });
  assert.deepEqual(en.curriculum.units, [{ unitKey: "en.intro", attempts: 2, bestPct: 83, lastPct: 83, passed: true }]);
  assert.deepEqual([en.curriculum.activitiesDone, en.curriculum.activitiesSkipped], [1, 1]);
  assert.deepEqual(en.reading, { completedPassages: 0, quizzes: 1, quizPct: 75 });
  assert.deepEqual(en.listening, { completedPassages: 0, dictationAttempts30d: 1, dictationAvgPct: 80 });
  assert.deepEqual(en.availability, { units: 5, grammarLessons: 15, passages: 10 });
  const zh = await learnerContext(db, "zh", NOW);
  assert.deepEqual([zh.goals.priority, zh.goals.share, zh.curriculum.units.length, zh.reading.quizzes, zh.listening.dictationAttempts30d], [1, 0.25, 0, 0, 0]);
  assert.equal(JSON.stringify(en).includes("snapshot"), false, "no word text or card content");
});
