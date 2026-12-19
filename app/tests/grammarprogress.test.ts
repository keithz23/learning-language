import test from "node:test";
import assert from "node:assert/strict";
import { userDb } from "./fixtures.ts";
import { emptyEvidence, masteryOf, ratingFor, rate, repeatedUnresolved, THRESHOLDS, type Evidence } from "../src/lib/grammarMastery.ts";
import * as G from "../src/lib/grammarProgress.ts";
import * as M from "../src/lib/mistakes.ts";
import { grade, parseExercise } from "../src/lib/exerciseEngine.ts";
import { LATEST_USER_SCHEMA } from "../src/lib/migrate.ts";

const T0 = new Date("2026-12-20T10:00:00Z");
const day = (n: number, h = 0) => new Date(T0.getTime() + n * 86400000 + h * 3600000);
const att = (n: number, ok: boolean, graded: "auto" | "self" = "auto", d = 0) => Array.from({ length: n }, (_, i) => ({ at: day(d, i), correct: ok, graded }));

test("schema v9 adds the grammar tables and keeps vocabulary tables untouched", async () => {
  assert.ok(LATEST_USER_SCHEMA >= 9);
  const { db } = (await userDb()) as any;
  for (const t of ["exercise_attempt", "grammar_state", "grammar_review_log", "mistake_dismissed", "card", "review_log", "dictation_attempt"]) assert.ok(await db.getFirstAsync("SELECT name FROM sqlite_master WHERE name = ?", [t]), t);
});

test("rating: Again below 60%, Hard 60-79%, Good from 80%; never Easy; nothing graded means no rating", () => {
  assert.deepEqual([ratingFor(5, 10), ratingFor(6, 10), ratingFor(7, 10), ratingFor(8, 10), ratingFor(10, 10), ratingFor(0, 0)], [1, 2, 2, 3, 3, null]);
});

test("mastery levels: lesson completion alone is never mastery", () => {
  const now = day(1);
  assert.equal(masteryOf(emptyEvidence(), now).level, "not-started");
  assert.equal(masteryOf({ ...emptyEvidence(), openedAt: day(0) }, now).level, "learning");
  assert.equal(masteryOf({ ...emptyEvidence(), openedAt: day(0), completedAt: day(0) }, now).level, "learning");
  const practiced: Evidence = { ...emptyEvidence(), completedAt: day(0), lastPracticedAt: day(0), dueAt: day(5), attempts: [...att(6, true), ...att(2, false)] };
  assert.equal(masteryOf(practiced, now).level, "practiced");
  assert.equal(masteryOf({ ...practiced, attempts: att(7, true) }, now).level, "learning", "7 answers is not enough");
  assert.equal(masteryOf({ ...practiced, attempts: [...att(6, true), ...att(4, false)] }, now).level, "learning", "60% is above the weak line but below 70: not practised");
});

test("demonstrated mastery needs volume, several days, high recent accuracy, long interval, not due, no open repeats; self-assessed answers do not count", () => {
  const now = day(30);
  const base: Evidence = { ...emptyEvidence(), completedAt: day(0), lastPracticedAt: day(28), dueAt: day(60), stabilityDays: 30, attempts: [...att(8, true, "auto", 0), ...att(8, true, "auto", 10), ...att(8, true, "auto", 28)] };
  assert.equal(masteryOf(base, now).level, "demonstrated");
  assert.equal(masteryOf({ ...base, stabilityDays: 10 }, now).level, "practiced");
  assert.equal(masteryOf({ ...base, attempts: att(24, true, "auto", 0) }, now).level, "practiced", "one day only");
  assert.equal(masteryOf({ ...base, attempts: att(24, true, "self", 0) }, now).level, "learning", "self-assessed answers never count");
  assert.equal(masteryOf({ ...base, unresolvedRepeats: 1 }, now).level, "needs-review");
  assert.equal(masteryOf({ ...base, dueAt: day(29) }, now).level, "needs-review");
  assert.equal(masteryOf({ ...base, lastPracticedAt: day(0) }, day(40)).level, "needs-review", "stale after 30 days");
});

test("needs-review when recent answers are weak", () => {
  const ev: Evidence = { ...emptyEvidence(), completedAt: day(0), lastPracticedAt: day(1), dueAt: day(9), attempts: [...att(2, true), ...att(5, false)] };
  const m = masteryOf(ev, day(2));
  assert.equal(m.level, "needs-review");
  assert.match(m.reason, /last 7 answers/);
});

test("repeated unresolved: two wrong answers and the latest still wrong", () => {
  assert.equal(repeatedUnresolved([{ key: "a", correct: false }, { key: "a", correct: false }, { key: "b", correct: false }, { key: "c", correct: false }, { key: "c", correct: false }, { key: "c", correct: true }]), 1);
});

test("grammar uses whole-day intervals (no learning steps) and the vocabulary scheduler version", () => {
  const first = rate(null, 3, T0);
  assert.ok(first.due.getTime() - T0.getTime() >= 86400000);
  const again = rate(first.stateJson, 1, first.due);
  assert.ok(again.due > first.due);
});

const outcome = (correct: boolean, graded: "auto" | "self" = "auto", category = "incorrect") => ({ correct, graded, given: "x", expected: ["y"], category: correct ? "correct" : category, explanationVi: "Giải thích", checklistVi: null });
const at = (db: any, key: string, ok: boolean, when: Date, o: Partial<G.AttemptInput> = {}) =>
  G.recordAttempt(db, { kind: "grammar", sourceId: "c1", key, lang: "en", conceptId: "c1", type: "fill", prompt: "Q " + key, outcome: outcome(ok), ...o }, when);

test("practice persists, schedules the first review, and an early second set is extra practice (no reschedule)", async () => {
  const { db } = (await userDb()) as any;
  await G.openLesson(db, "en", "c1", "en.articles", T0);
  for (let i = 0; i < 5; i++) await at(db, "e" + i, true, T0);
  const r1 = await G.finishPractice(db, { lang: "en", conceptId: "c1", conceptKey: "en.articles", answers: Array(5).fill({ correct: true, graded: "auto" }), lesson: true, now: T0 });
  assert.deepEqual([r1.rating, r1.rescheduled], [3, true]);
  const r2 = await G.finishPractice(db, { lang: "en", conceptId: "c1", conceptKey: "en.articles", answers: Array(5).fill({ correct: false, graded: "auto" }), now: day(0, 2) });
  assert.equal(r2.rescheduled, false, "not due yet");
  assert.equal((await db.getAllAsync("SELECT * FROM grammar_review_log")).length, 1);
  const m = await G.masteryFor(db, "en", "c1", day(0, 3));
  assert.equal(m.completed, true);
  assert.equal(m.level, "learning");
  // persists: a fresh read of the same database gives the same answer (restart)
  assert.equal((await G.masteryFor(db, "en", "c1", day(0, 3))).level, "learning");
  // due later -> needs review
  const later = new Date(r1.due!.getTime() + 1000);
  assert.equal((await G.masteryFor(db, "en", "c1", later)).level, "needs-review");
  assert.deepEqual((await G.dueConcepts(db, "en", later)).map((x) => x.conceptId), ["c1"]);
  assert.deepEqual(await G.dueConcepts(db, "zh", later), []);
  const r3 = await G.finishPractice(db, { lang: "en", conceptId: "c1", conceptKey: "en.articles", answers: Array(5).fill({ correct: true, graded: "auto" }), now: later });
  assert.equal(r3.rescheduled, true);
  assert.ok(r3.due! > later);
});

test("self-assessed answers do not schedule; vocabulary cards and reviews are untouched; languages are independent", async () => {
  const { db } = (await userDb()) as any;
  const r = await G.finishPractice(db, { lang: "zh", conceptId: "z1", conceptKey: "zh.test", answers: [{ correct: true, graded: "self" }], now: T0 });
  assert.deepEqual([r.rating, r.rescheduled], [null, false]);
  assert.equal((await db.getAllAsync("SELECT * FROM card")).length, 0);
  assert.equal((await db.getAllAsync("SELECT * FROM review_log")).length, 0);
  assert.equal((await G.masteryAll(db, "en", T0)).size, 0);
  assert.equal((await G.masteryAll(db, "zh", T0)).get("z1")!.level, "learning");
});

test("reset forgets one language's grammar only", async () => {
  const { db } = (await userDb()) as any;
  await at(db, "e1", true, T0);
  await at(db, "z1", true, T0, { lang: "zh", conceptId: "z" });
  await G.finishPractice(db, { lang: "en", conceptId: "c1", conceptKey: "en.a", answers: [{ correct: true, graded: "auto" }], now: T0 });
  await G.resetGrammar(db, "en");
  assert.equal((await db.getAllAsync("SELECT * FROM exercise_attempt")).length, 1);
  assert.equal((await db.getAllAsync("SELECT * FROM grammar_state")).length, 0);
});

test("mistake notebook: one entry per thing, failed-attempt count, resolved when the latest answer is right, reopened by a new failure", async () => {
  const { db } = (await userDb()) as any;
  await at(db, "e1", false, day(0));
  await at(db, "e1", false, day(1));
  await at(db, "e2", false, day(1), { outcome: outcome(false, "auto", "a-an-choice") });
  await at(db, "e2", true, day(2));
  await at(db, "e3", true, day(2));
  const open = await M.listMistakes(db, { lang: "en" });
  assert.deepEqual(open.map((m) => [m.key, m.attempts, m.status]), [["ex:e1", 2, "open"]]);
  const all = await M.listMistakes(db, { lang: "en", status: "any" });
  assert.deepEqual(all.map((m) => [m.key, m.status, m.category]), [["ex:e1", "open", "incorrect"], ["ex:e2", "resolved", "a-an-choice"]]);
  assert.equal(open[0].conceptId, "c1");
  assert.deepEqual(open[0].retry, { kind: "exercise", exerciseKey: "e1", sourceKind: "grammar", sourceId: "c1" });
  assert.deepEqual((await M.listMistakes(db, { lang: "zh" })), []);
  assert.deepEqual((await M.listMistakes(db, { lang: "en", repeatedOnly: true })).map((m) => m.key), ["ex:e1"]);
  await M.dismiss(db, "ex:e1", day(3));
  assert.equal((await M.listMistakes(db, { lang: "en" })).length, 0);
  assert.equal((await M.listMistakes(db, { lang: "en", status: "dismissed" })).length, 1);
  await at(db, "e1", false, day(4));
  assert.equal((await M.listMistakes(db, { lang: "en" }))[0].attempts, 3, "a newer failure reopens a dismissed mistake");
  await M.restore(db, "ex:e1");
  const s = await M.summarize(db, "en");
  assert.deepEqual([s.open, s.repeated, s.bySkill.grammar, s.byGrammarConcept.get("c1")], [1, 1, 1, 1]);
});

test("the notebook reads dictation and flashcard history in place and filters by language and skill", async () => {
  const { db, u } = (await userDb()) as any;
  await db.runAsync("INSERT INTO dictation_attempt(id,source_kind,source_id,sentence_ord,language_code,expected,answer,accuracy_pct,missing_json,wrong_json,extra_json,attempt_no,at_utc) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ["d1", "pack", "p1", 2, "en", "She has a sore throat.", "She has a sore troat.", 80, "[]", JSON.stringify([{ expected: "throat", answer: "troat" }]), "[]", 1, day(0).toISOString()]);
  await db.runAsync("INSERT INTO dictation_attempt(id,source_kind,source_id,sentence_ord,language_code,expected,answer,accuracy_pct,missing_json,wrong_json,extra_json,attempt_no,at_utc) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ["d2", "pack", "p2", 0, "zh", "我有一本書。", "我有書。", 60, JSON.stringify(["一", "本"]), "[]", "[]", 1, day(0).toISOString()]);
  u.prepare("INSERT INTO card(id,saved_word_id,language_code,content_ref,front,back,due_at_utc,scheduler_version,state_json,created_at_utc) VALUES ('c1',NULL,'en','lex1','apple','a fruit',?, 'v','{}',?)").run(day(0).toISOString(), day(0).toISOString());
  u.prepare("INSERT INTO review_log(id,card_id,reviewed_at_utc,rating,scheduler_version,previous_state_json,next_state_json) VALUES ('r1','c1',?,1,'v','{}','{}')").run(day(1).toISOString());
  const en = await M.listMistakes(db, { lang: "en" });
  assert.deepEqual(en.map((m) => [m.skill, m.category]).sort(), [["dictation", "wrong-word"], ["vocabulary", "forgot"]]);
  const dict = en.find((m) => m.skill === "dictation")!;
  assert.deepEqual(dict.lookup, ["throat"]);
  assert.deepEqual(dict.retry, { kind: "dictation", sourceKind: "pack", sourceId: "p1", ord: 2 });
  assert.equal(en.find((m) => m.skill === "vocabulary")!.lexemeRef, "lex1");
  assert.deepEqual((await M.listMistakes(db, { skill: "dictation" })).map((m) => m.lang).sort(), ["en", "zh"]);
  assert.deepEqual((await M.listMistakes(db, { lang: "zh" })).map((m) => m.category), ["missing-word"]);
  // a good review afterwards resolves the flashcard mistake without any new table
  u.prepare("INSERT INTO review_log(id,card_id,reviewed_at_utc,rating,scheduler_version,previous_state_json,next_state_json) VALUES ('r2','c1',?,3,'v','{}','{}')").run(day(2).toISOString());
  assert.deepEqual((await M.listMistakes(db, { lang: "en", skill: "vocabulary" })), []);
  // nothing was copied: the only new table written by the notebook is the dismissal list
  assert.equal((await db.getAllAsync("SELECT * FROM exercise_attempt")).length, 0);
});

test("reading-comprehension answers are recorded through the same attempt table", async () => {
  const { db } = (await userDb()) as any;
  const q = parseExercise({ id: "p1:q0", ex_key: "q0", type: "mcq", stage: "recall", prompt: "Where?", prompt_vi: null, data_json: JSON.stringify({ choices: [{ text: "park", correct: true }, { text: "school", correct: false }] }), explanation_vi: "Câu 2.", self_assess: 0 }, "en")!;
  const o = grade(q, { type: "mcq", choice: 1 });
  await G.recordAttempt(db, { kind: "reading", sourceId: "p1", key: "p1:q0", lang: "en", type: "mcq", prompt: q.prompt, outcome: o }, T0);
  const m = await M.listMistakes(db, { skill: "reading" });
  assert.deepEqual([m.length, m[0].skill, m[0].expected, m[0].given, m[0].conceptId], [1, "reading", ["park"], "school", null]);
  assert.equal(THRESHOLDS.practicedAnswers, 8);
});
