import test from "node:test";
import assert from "node:assert/strict";
import { userDb } from "./fixtures.ts";
import * as D from "../src/lib/curriculumData.ts";
import * as G from "../src/lib/curriculumProgress.ts";
import type { Activity, ActKind, UnitDetail } from "../src/lib/curriculumPack.ts";
import { finishPractice, recordAttempt } from "../src/lib/grammarProgress.ts";
import { savePosition } from "../src/lib/readingState.ts";

const NOW = new Date("2026-12-21T09:00:00Z");
const act = (id: string, kind: ActKind, ref: string | null, ord: number, words: string[] = []): Activity => ({ id, lessonId: "l", key: id, ord, kind, titleVi: "T-" + id, estMinutes: 5, refId: ref, payload: {}, words: words.map((w) => ({ surface: w, lexemeRef: w })) });
const mk = (id: string, order: number, pre: string[], lang: "en" | "zh" = "en"): UnitDetail => ({
  id, key: `${lang}.${id}`, slug: id, lang, title: "Unit " + id, titleVi: id, order, estMinutes: 20, reviewStatus: "preview", levelKey: "l", levelLabel: "Foundation 1", levelTitleVi: "x", levelOrder: 1, pathKey: "p", goalKey: "g",
  prerequisites: pre, packId: "cp", packVersion: "1", fixture: true, objectives: [], criteria: [], noteLocal: null, generation: "ai-assisted-original",
  lessons: [{ id: "l" + id, key: "l", title: "l", titleVi: "l", ord: 0, activities: [act(id + "g", "grammar", "c-" + id, 0), act(id + "r", "reading", "p-" + id, 1), act(id + "s", "speaking", null, 2)] }], assessment: { passPct: 70, items: [] } });
const U1 = mk("u1", 1, []), U2 = mk("u2", 2, ["u1"]);
const loaders = (list = [U1, U2]) => ({ units: list, getUnit: async (id: string) => list.find((u) => u.id === id) ?? null });

test("path view: derived progress from grammar/reading history plus explicit marks; the next unit unlocks only when the first is complete", async () => {
  const { db } = (await userDb()) as any;
  let v = await D.loadPathView(db, "en", loaders(), NOW);
  assert.equal(v.position.current?.id, "u1"); assert.equal(v.units[0].progress!.status, "not-started");
  await finishPractice(db, { lang: "en", conceptId: "c-u1", conceptKey: "en.c", answers: Array(5).fill({ correct: true, graded: "auto" }), lesson: true, now: NOW });
  await savePosition(db, "pack", "p-u1", "en", 5, 5, NOW);
  v = await D.loadPathView(db, "en", loaders(), NOW);
  assert.deepEqual([v.units[0].progress!.done, v.units[0].progress!.next?.id, v.units[0].progress!.status], [2, "u1s", "in-progress"]);
  assert.equal(v.position.continuing, true);
  await G.markActivity(db, "en", U1, U1.lessons[0].activities[2], "done", null, NOW);
  v = await D.loadPathView(db, "en", loaders(), NOW);
  assert.equal(v.units[0].progress!.status, "completed"); assert.equal(v.position.current?.id, "u2");
  // Unit completion is not mastery: no assessment passed yet.
  assert.equal(v.units[0].progress!.assessment.passed, false);
});
test("skipping familiar material completes a unit without recording any mastery; a mark can be undone", async () => {
  const { db } = (await userDb()) as any;
  const v = await D.loadPathView(db, "en", loaders(), NOW);
  const n = await G.skipUnit(db, "en", U1, v.units[0].progress!.states, NOW);
  assert.equal(n, 3);
  const v2 = await D.loadPathView(db, "en", loaders(), NOW);
  assert.equal(v2.units[0].progress!.status, "completed"); assert.equal(v2.units[0].progress!.skipped, 3);
  assert.equal((await db.getFirstAsync("SELECT COUNT(*) AS n FROM grammar_state")).n, 0, "no grammar state was created by skipping");
  await G.clearMark(db, "en", "u1g");
  const v3 = await D.loadPathView(db, "en", loaders(), NOW);
  assert.equal(v3.units[0].progress!.next?.id, "u1g");
});
test("assessment attempts: pass/fail, best score, weak concepts surface; languages stay independent", async () => {
  const { db } = (await userDb()) as any;
  assert.deepEqual(await G.recordAssessment(db, "en", U1, 3, 6, 70, ["c-u1"], NOW), { pct: 50, passed: false });
  let v = await D.loadPathView(db, "en", loaders(), NOW);
  assert.equal(v.units[0].progress!.assessment.attempts, 1); assert.deepEqual(v.units[0].progress!.weakConcepts, ["c-u1"]);
  assert.equal(v.units[0].progress!.status, "in-progress");
  await G.recordAssessment(db, "en", U1, 5, 6, 70, [], new Date(NOW.getTime() + 60000));
  v = await D.loadPathView(db, "en", loaders(), new Date(NOW.getTime() + 120000));
  assert.deepEqual([v.units[0].progress!.status, v.units[0].progress!.assessment.bestPct, v.units[0].progress!.weakConcepts], ["passed", 83, []]);
  const zh = await D.loadPathView(db, "zh", loaders([mk("z1", 1, [], "zh")]), NOW);
  assert.equal(zh.units[0].progress!.assessment.attempts, 0);
  assert.equal((await D.loadPathView(db, "zh", loaders(), NOW)).units.length, 0, "units of another language never appear");
});
test("repeated grammar mistakes make the unit's concept weak (mastery feeds the path)", async () => {
  const { db } = (await userDb()) as any;
  for (let i = 0; i < 4; i++) await recordAttempt(db, { kind: "grammar", sourceId: "c-u1", key: "k" + i, lang: "en", conceptId: "c-u1", type: "fill", prompt: "q", outcome: { correct: false, graded: "auto", given: "x", expected: ["y"], category: "incorrect", explanationVi: "e", checklistVi: null } }, NOW);
  const v = await D.loadPathView(db, "en", loaders(), NOW);
  assert.deepEqual(v.units[0].progress!.weakConcepts, ["c-u1"]);
  const ev = D.curriculumEvidence(v);
  assert.equal(ev.activities[0].weak, true); assert.ok(ev.weakConcepts >= 1);
});
test("plan evidence: current unit's next activities with targets; missing content and no packs are handled", async () => {
  const { db } = (await userDb()) as any;
  const v = await D.loadPathView(db, "en", loaders(), NOW);
  const ev = D.curriculumEvidence(v, { passagePack: () => "rp" });
  assert.equal(ev.state, "active"); assert.equal(ev.unit?.key, "en.u1"); assert.deepEqual(ev.activities.map((a) => a.id), ["u1g", "u1r", "u1s"]);
  assert.deepEqual(ev.activities[1].target, { path: "/passage/[id]", params: { id: "p-u1", pack: "rp" } });
  assert.equal(ev.remainingMinutes, 30);
  assert.equal(D.curriculumEvidence(await D.loadPathView(db, "en", loaders([]), NOW)).state, "none");
  const broken = await D.loadPathView(db, "en", { units: [U1], getUnit: async () => { throw new Error("pack gone"); } }, NOW);
  assert.deepEqual(broken.missing, ["Unit u1"]); assert.equal(D.curriculumEvidence(broken).state, "none");
});
