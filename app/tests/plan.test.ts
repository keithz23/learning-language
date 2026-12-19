import test from "node:test";
import assert from "node:assert/strict";
import { buildPlan, BUDGET, DEFAULT_PLAN, parsePlanPrefs, type LangEvidence, type PlanPrefs } from "../src/lib/plan.ts";

const NOW = new Date("2026-12-21T09:00:00Z");
const ev = (lang: "en" | "zh", o: Partial<LangEvidence> = {}): LangEvidence => ({
  lang, dueCards: 0, newAllowed: 0, reviewsToday: 0, dailyGoal: 20, dueGrammar: [], nextGrammar: null, grammarBlocked: false, openMistakes: 0, repeatedMistakes: 0,
  reading: null, listening: null, dictationReady: null, done: { vocab: 0, grammar: 0, reading: 0, listening: 0, dictation: 0, mistakes: 0, newWords: 0 }, ...o,
});
const rich = (lang: "en" | "zh") => ev(lang, {
  dueCards: 30, newAllowed: 5, dueGrammar: [{ id: "g1", title: "Articles" }], nextGrammar: { id: "g2", title: "Past simple", minutes: 8, continuing: false }, openMistakes: 4, repeatedMistakes: 1,
  reading: { id: "r1", title: "My morning", continuing: false }, listening: { id: "l1", title: "My morning", continuing: true }, dictationReady: { id: "l1", title: "My morning" },
});
const P = (o: Partial<PlanPrefs> = {}): PlanPrefs => ({ ...DEFAULT_PLAN, ...o });

test("every item carries a reason and a target, and the plan respects the time budget for each size", () => {
  for (const size of ["short", "normal", "extended"] as const) {
    const plan = buildPlan(P({ size }), [rich("en"), rich("zh")], NOW);
    assert.ok(plan.items.length > 0);
    assert.ok(plan.minutes <= BUDGET[size] + 1e-9, `${size}: ${plan.minutes} > ${BUDGET[size]}`);
    for (const it of plan.items) { assert.ok(it.reason.length > 10, it.id); assert.ok(it.target.path.startsWith("/")); assert.ok(it.minutes >= 1); }
    assert.equal(new Set(plan.items.map((i) => i.id)).size, plan.items.length, "no duplicate items");
  }
  assert.ok(buildPlan(P({ size: "extended" }), [rich("en"), rich("zh")], NOW).items.length > buildPlan(P({ size: "short" }), [rich("en"), rich("zh")], NOW).items.length);
});

test("language priority and single-language goals are respected; the other language's history never leaks in", () => {
  const both = buildPlan(P({ first: "zh" }), [rich("en"), rich("zh")], NOW);
  assert.equal(both.items[0].lang, "zh");
  assert.ok(both.items.some((i) => i.lang === "en"));
  const en = buildPlan(P({ langs: "en" }), [rich("en"), rich("zh")], NOW);
  assert.deepEqual([...new Set(en.items.map((i) => i.lang))], ["en"]);
  const zh = buildPlan(P({ langs: "zh", size: "short" }), [ev("en", { dueCards: 99 }), rich("zh")], NOW);
  assert.ok(zh.items.every((i) => i.lang === "zh"));
});

test("due reviews are capped by time and the daily goal, never unlimited, and a backlog is explained instead of piling up", () => {
  const plan = buildPlan(P({ langs: "en", size: "short" }), [ev("en", { dueCards: 400 })], NOW);
  const r = plan.items.find((i) => i.kind === "vocab-review")!;
  assert.match(r.title, /^\d+ English flashcard reviews$/);
  const n = Number(r.title.split(" ")[0]);
  assert.ok(n <= 12 && n >= 1, `cap ${n}`);
  assert.match(r.reason, /400 cards are due; \d+ fit/);
  assert.ok(plan.notes.some((x) => /lower "new cards per day"/.test(x)));
  const done = buildPlan(P({ langs: "en" }), [ev("en", { dueCards: 50, reviewsToday: 20 })], NOW);
  assert.ok(!done.items.some((i) => i.kind === "vocab-review"));
  assert.ok(done.notes.some((x) => /goal reached/.test(x)));
});

test("focus puts that activity first among the optional items; balanced rotates by day", () => {
  const first = (focus: PlanPrefs["focus"]) => buildPlan(P({ langs: "en", size: "extended", focus }), [ev("en", { ...rich("en"), dueCards: 0, dueGrammar: [], openMistakes: 0, repeatedMistakes: 0 })], NOW).items.map((i) => i.kind)[0];
  assert.equal(first("grammar"), "grammar-lesson");
  assert.equal(first("reading"), "reading");
  assert.equal(first("listening"), "listening");
  assert.equal(first("vocabulary"), "vocab-new");
  const seen = new Set<string>();
  for (let d = 0; d < 4; d++) seen.add(buildPlan(P({ langs: "en", size: "extended" }), [{ ...rich("en"), dueCards: 0, dueGrammar: [], openMistakes: 0, repeatedMistakes: 0 }], new Date(NOW.getTime() + d * 86400000)).items[0].kind);
  assert.equal(seen.size, 4, "balanced rotation visits each activity");
  assert.match(buildPlan(P({ langs: "en", size: "extended", focus: "grammar" }), [rich("en")], NOW).items.find((i) => i.kind === "grammar-lesson")!.reason, /^Your focus is grammar/);
});

test("grammar review and mistake retry come before optional activities; dictation follows listening", () => {
  const plan = buildPlan(P({ langs: "en", size: "extended", focus: "listening" }), [rich("en")], NOW);
  const kinds = plan.items.map((i) => i.kind);
  assert.ok(kinds.indexOf("grammar-review") < kinds.indexOf("listening"));
  assert.ok(kinds.indexOf("mistakes") < kinds.indexOf("listening"));
  assert.equal(kinds[kinds.indexOf("listening") + 1], "dictation");
  assert.match(plan.items.find((i) => i.kind === "mistakes")!.reason, /more than once/);
});

test("nothing to do is said plainly; blocked grammar is explained; done flags follow today's activity", () => {
  const empty = buildPlan(P({ langs: "en" }), [ev("en")], NOW);
  assert.equal(empty.items.length, 0);
  assert.ok(empty.notes.some((n) => /nothing is due/.test(n)));
  assert.ok(buildPlan(P({ langs: "en" }), [ev("en", { grammarBlocked: true })], NOW).notes.some((n) => /no grammar lesson is ready/.test(n)));
  const d = buildPlan(P({ langs: "en", size: "extended" }), [{ ...rich("en"), done: { ...rich("en").done, reading: 1, vocab: 99 } }], NOW);
  assert.equal(d.items.find((i) => i.kind === "reading")!.done, true);
  assert.equal(d.items.find((i) => i.kind === "vocab-review")!.done, true);
  assert.equal(d.items.find((i) => i.kind === "listening")!.done, false);
});

test("what does not fit is offered as optional extras, never silently queued for tomorrow", () => {
  const plan = buildPlan(P({ langs: "en", size: "short" }), [rich("en")], NOW);
  assert.ok(plan.extra.length <= 2);
  for (const x of plan.extra) assert.ok(!plan.items.some((i) => i.id === x.id));
});

test("preferences parse from settings with safe defaults", () => {
  assert.deepEqual(parsePlanPrefs({}), DEFAULT_PLAN);
  assert.deepEqual(parsePlanPrefs({ plan_focus: "grammar", plan_langs: "zh", plan_first: "zh", plan_size: "short" }), { focus: "grammar", langs: "zh", first: "zh", size: "short" });
  assert.deepEqual(parsePlanPrefs({ plan_focus: "nonsense", plan_size: "huge" }), DEFAULT_PLAN);
});
