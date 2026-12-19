import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/lib/curriculumPack.ts";

const act = (id: string, kind: C.ActKind, ref: string | null, ord: number, words: string[] = []): C.Activity => ({ id, lessonId: "l", key: id, ord, kind, titleVi: id, estMinutes: 5, refId: ref, payload: {}, words: words.map((w) => ({ surface: w, lexemeRef: w })) });
const unit = (id: string, order: number, pre: string[] = [], acts: C.Activity[] = []): C.UnitDetail => ({
  id, key: "en." + id, slug: id, lang: "en", title: id, titleVi: id, order, estMinutes: 30, reviewStatus: "preview", levelKey: "l1", levelLabel: "Foundation 1", levelTitleVi: "x", levelOrder: 1, pathKey: "p", goalKey: "g",
  prerequisites: pre, packId: "p", packVersion: "1", fixture: true, objectives: [], criteria: [], noteLocal: null, generation: "ai-assisted-original",
  lessons: [{ id: "l", key: "l", title: "l", titleVi: "l", ord: 0, activities: acts }], assessment: { passPct: 70, items: [] } });
const A = [act("v", "vocab", null, 0, ["a", "b", "c", "d", "e"]), act("g", "grammar", "c1", 1), act("r", "reading", "p1", 2), act("s", "speaking", null, 3)];

test("manifest parsing refuses wrong kind, extra keys, unsafe names and bad artifacts", () => {
  const ok = { artifacts: [{ path: "curriculum.sqlite", sha256: "a".repeat(64), bytes: 10 }], dictionaryPack: { packId: "d", minPackVersion: "1" }, fixture: true, formatVersion: 1, grammarPack: null, languages: ["en"], packId: "c", packKind: "curriculum", packVersion: "1", readingPack: null, redistributable: false, schemaVersion: 1 };
  assert.equal(C.parseCurriculumManifest(JSON.stringify(ok)).artifact.bytes, 10);
  for (const bad of [{ ...ok, packKind: "grammar" }, { ...ok, extra: 1 }, { ...ok, packId: "../x" }, { ...ok, artifacts: [] }, { ...ok, artifacts: [{ ...ok.artifacts[0], path: "x.sqlite" }] }, { ...ok, languages: ["fr"] }])
    assert.throws(() => C.parseCurriculumManifest(JSON.stringify(bad)), C.CurriculumPackError);
  assert.throws(() => C.parseCurriculumManifest("nope"), C.CurriculumPackError);
});
test("activity state is derived from existing signals; speaking needs an explicit mark; explicit wins", () => {
  const s = C.emptySignals();
  assert.deepEqual(A.map((a) => C.activityState(a, s)), ["todo", "todo", "todo", "todo"]);
  s.grammarCompleted.add("c1"); s.readDone.add("p1"); ["a", "b", "c", "d"].forEach((x) => s.savedLexemes.add(x));
  assert.deepEqual(A.map((a) => C.activityState(a, s)), ["done", "done", "done", "todo"]);
  s.savedLexemes.delete("d");
  assert.equal(C.activityState(A[0], s), "todo", "3 of 5 saved is under 80%");
  s.explicit.set("s", "done"); s.explicit.set("g", "skipped");
  assert.equal(C.activityState(A[3], s), "done");
  assert.equal(C.activityState(A[1], s), "skipped");
});
test("unit progress: skipping counts as completed but is not mastery or a pass; weak concepts stay visible", () => {
  const u = unit("u1", 1, [], A);
  let p = C.unitProgress(u, C.emptySignals());
  assert.equal(p.status, "not-started"); assert.equal(p.next?.id, "v"); assert.equal(p.minutesLeft, 20);
  const s = C.emptySignals(); s.explicit.set("v", "skipped"); s.explicit.set("g", "skipped"); s.explicit.set("r", "done");
  p = C.unitProgress(u, s, C.NO_ASSESSMENT, new Set(["c1"]));
  assert.equal(p.status, "in-progress"); assert.equal(p.next?.id, "s"); assert.equal(p.skipped, 2);
  s.explicit.set("s", "done");
  p = C.unitProgress(u, s, C.NO_ASSESSMENT, new Set(["c1"]));
  assert.equal(p.completed, true); assert.equal(p.status, "completed"); assert.deepEqual(p.weakConcepts, ["c1"]);
  p = C.unitProgress(u, s, C.summarizeAttempts([{ pct: 50, passed: false, at: "1" }, { pct: 80, passed: true, at: "2" }]));
  assert.equal(p.status, "passed"); assert.equal(p.assessment.bestPct, 80);
  assert.equal(C.unitProgress(unit("e", 1, [], []), s).status, "not-started", "a unit with no activities is never 'completed'");
});
test("assessment attempt only (nothing else done) is in-progress", () => {
  const p = C.unitProgress(unit("u", 1, [], A), C.emptySignals(), C.summarizeAttempts([{ pct: 40, passed: false, at: "1" }]));
  assert.equal(p.status, "in-progress");
  assert.deepEqual(C.assessmentResult(7, 10, 70), { pct: 70, passed: true });
  assert.deepEqual(C.assessmentResult(0, 0, 70), { pct: 0, passed: false });
});
test("path position: continue started unit; else lowest unlocked; prerequisites gate; missing prerequisite does not", () => {
  const us = [unit("u1", 1), unit("u2", 2, ["u1"]), unit("u3", 3, ["u2"])];
  const st = (o: Record<string, C.UnitProgress["status"]>) => new Map(Object.entries(o));
  let r = C.pathPosition(us, st({}));
  assert.equal(r.current?.id, "u1"); assert.equal(r.continuing, false);
  r = C.pathPosition(us, st({ u1: "completed", u2: "in-progress" }));
  assert.equal(r.current?.id, "u2"); assert.equal(r.continuing, true);
  r = C.pathPosition(us, st({ u1: "passed" }));
  assert.equal(r.current?.id, "u2");
  r = C.pathPosition([us[1], us[2]], st({}));
  assert.equal(r.current?.id, "u2", "u1 is not installed so it cannot block u2");
  r = C.pathPosition(us, st({ u1: "completed", u2: "completed", u3: "passed" }));
  assert.equal(r.finished, true); assert.equal(r.current, null);
  r = C.pathPosition([unit("a", 1, ["b"]), unit("b", 2, ["a"])], st({}));
  assert.equal(r.blocked, true);
  assert.deepEqual(C.unmetUnitPrerequisites(us[2], us, st({ u2: "in-progress" })).map((x) => x.id), ["u2"]);
});
test("dedupe prefers approved, then newer version", () => {
  const r = C.dedupeUnits([{ id: "a", reviewStatus: "preview", packVersion: "2" }, { id: "a", reviewStatus: "approved", packVersion: "1" }, { id: "b", reviewStatus: "preview", packVersion: "1" }, { id: "b", reviewStatus: "preview", packVersion: "3" }]);
  assert.equal(r.find((x) => x.id === "a")!.packVersion, "1"); assert.equal(r.find((x) => x.id === "b")!.packVersion, "3");
});
test("activity targets reuse existing screens and carry the pack param", () => {
  const t = C.activityTarget(act("r", "reading", "p1", 0), "u", { passagePack: () => "rp" });
  assert.deepEqual(t, { path: "/passage/[id]", params: { id: "p1", pack: "rp" } });
  assert.equal(C.activityTarget(act("v", "vocab", null, 0, ["x", "y"]), "u").params.ids, "x,y");
  assert.equal(C.activityTarget(act("s", "speaking", null, 0), "u1").path, "/unit-task/[id]");
});
