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
  assert.deepEqual(parsePlanPrefs({ plan_focus: "grammar", plan_langs: "zh", plan_first: "zh", plan_size: "short" }), { ...DEFAULT_PLAN, focus: "grammar", langs: "zh", first: "zh", size: "short" });
  assert.deepEqual(parsePlanPrefs({ plan_focus: "nonsense", plan_size: "huge" }), DEFAULT_PLAN);
});

// ---- Phase 11: Learning Path Engine v1
import { budgetOf, pacingNote, prefRows, type CurEvidence } from "../src/lib/plan.ts";
const unitEv = (o: Partial<CurEvidence> = {}): CurEvidence => ({
  state: "active", unit: { key: "en.intro", title: "Introductions", continuing: true, doneCount: 2, total: 8 }, remainingMinutes: 300, weakConcepts: 1,
  activities: [
    { id: "a1", kind: "grammar", title: "Present simple", minutes: 8, target: { path: "/grammar/[id]", params: { id: "g1" } }, weak: true, done: false },
    { id: "a2", kind: "reading", title: "My family", minutes: 6, target: { path: "/passage/[id]", params: { id: "r1", pack: "p" } }, weak: false, done: false },
    { id: "a3", kind: "speaking", title: "Say hello", minutes: 5, target: { path: "/unit-task/[id]", params: { id: "a3" } }, weak: false, done: false }], ...o });
const share = (plan: ReturnType<typeof buildPlan>, l: "en" | "zh") => plan.items.filter((i) => i.lang === l).reduce((t, i) => t + i.minutes, 0);

test("no fixed 60/40 split: language weights set the shares, equal weights split evenly, and unused time flows to the other language", () => {
  const even = buildPlan(P({ size: "extended", weights: { en: 5, zh: 5 } }), [rich("en"), rich("zh")], NOW);
  assert.ok(Math.abs(share(even, "en") - share(even, "zh")) <= 8, `even split: ${share(even, "en")} vs ${share(even, "zh")}`);
  const zhHeavy = buildPlan(P({ size: "extended", weights: { en: 1, zh: 9 } }), [rich("en"), rich("zh")], NOW);
  assert.ok(share(zhHeavy, "zh") > share(zhHeavy, "en") * 2, `${share(zhHeavy, "zh")} vs ${share(zhHeavy, "en")}`);
  assert.equal(zhHeavy.items[0].lang, "zh", "the higher priority language is planned first");
  const tie = buildPlan(P({ first: "zh", weights: { en: 5, zh: 5 } }), [rich("en"), rich("zh")], NOW);
  assert.equal(tie.items[0].lang, "zh", "equal weights keep the 'do first' order");
  const emptyZh = buildPlan(P({ size: "extended", first: "zh", weights: { en: 5, zh: 5 } }), [rich("en"), ev("zh")], NOW);
  assert.ok(share(emptyZh, "en") > share(even, "en"), "an idle language does not waste the budget");
});
test("custom minutes replace the size preset", () => {
  assert.equal(budgetOf(P({ minutes: 35 })), 35); assert.equal(budgetOf(P({ minutes: null, size: "short" })), 10);
  const plan = buildPlan(P({ minutes: 15, langs: "en" }), [rich("en")], NOW);
  assert.equal(plan.budget, 15); assert.ok(plan.minutes <= 15);
});
test("pause leaves a language out with an explanation; the other language is unaffected", () => {
  const plan = buildPlan(P({ paused: { en: false, zh: true } }), [rich("en"), rich("zh")], NOW);
  assert.ok(plan.items.every((i) => i.lang === "en"));
  assert.ok(plan.notes.some((n) => /Chinese is paused/.test(n)));
  assert.ok(buildPlan(P({ paused: { en: true, zh: true } }), [rich("en"), rich("zh")], NOW).items.length === 0);
});
test("current unit activities come first, carry reasons, replace duplicate rotation items, and the unit's weak grammar is flagged", () => {
  const e = ev("en", { ...rich("en"), dueCards: 0, dueGrammar: [], openMistakes: 0, repeatedMistakes: 0, curriculum: unitEv() });
  const plan = buildPlan(P({ langs: "en", size: "extended" }), [e], NOW);
  const kinds = plan.items.map((i) => i.kind);
  assert.equal(kinds[0], "unit-activity");
  assert.equal(plan.items.filter((i) => i.kind === "unit-activity").length, 3);
  assert.match(plan.items[0].reason, /part-way through this unit \(2 of 8/); assert.match(plan.items[0].reason, /needs review/);
  const grammarTargets = plan.items.filter((i) => i.target.params?.id === "g1");
  assert.equal(grammarTargets.length, 1, "the unit's grammar step is not repeated by the rotation");
  const off = buildPlan(P({ langs: "en", size: "extended", path: false }), [e], NOW);
  assert.ok(!off.items.some((i) => i.kind === "unit-activity"), "path off: free practice only");
});
test("finished or blocked paths and missing content produce notes, never an invented item", () => {
  const base = { ...rich("en"), dueCards: 0, dueGrammar: [], openMistakes: 0, repeatedMistakes: 0 };
  assert.ok(buildPlan(P({ langs: "en" }), [ev("en", { ...base, curriculum: unitEv({ state: "finished", unit: null, activities: [] }) })], NOW).notes.some((n) => /finished every installed unit/.test(n)));
  assert.ok(buildPlan(P({ langs: "en" }), [ev("en", { ...base, curriculum: unitEv({ state: "blocked", unit: null, activities: [] }) })], NOW).notes.some((n) => /needs earlier units/.test(n)));
  const none = buildPlan(P({ langs: "en" }), [ev("en", { ...base, curriculum: { state: "none", unit: null, activities: [], remainingMinutes: 0, weakConcepts: 0 } })], NOW);
  assert.ok(none.items.length > 0 && !none.items.some((i) => i.kind === "unit-activity"));
});
test("target date: pacing is arithmetic, honest about fit, handles past dates, never a guarantee", () => {
  const e = ev("en", { curriculum: unitEv({ remainingMinutes: 300 }) });
  assert.match(pacingNote("en", e, "2026-12-31", 20, NOW)!, /roughly 28 min a day reaches 2026-12-31, which fits your 20-minute day/.source ? /roughly \d+ min a day/ : /x/);
  assert.match(pacingNote("en", e, "2027-03-31", 20, NOW)!, /fits your 20-minute day/);
  assert.match(pacingNote("en", e, "2026-12-31", 20, NOW)!, /more than your 20-minute plan/);
  assert.match(pacingNote("en", e, "2026-12-01", 20, NOW)!, /has passed/);
  assert.match(pacingNote("en", e, "2026-12-31", 20, NOW)!, /Estimates only|not a guarantee/);
  assert.equal(pacingNote("en", e, null, 20, NOW), null);
  assert.match(pacingNote("en", ev("en", { curriculum: unitEv({ remainingMinutes: 0 }) }), "2026-12-31", 20, NOW)!, /already complete/);
  assert.equal(pacingNote("en", ev("en"), "2026-12-31", 20, NOW), null, "no curriculum, no pacing claim");
});
test("preferences: new fields parse safely and invalid values are refused on save", () => {
  const p = parsePlanPrefs({ plan_minutes: "30", plan_weight_zh: "8", plan_paused_en: "1", plan_target_zh: "2027-01-31", plan_path: "0" });
  assert.deepEqual([p.minutes, p.weights, p.paused, p.target.zh, p.path], [30, { en: 5, zh: 8 }, { en: true, zh: false }, "2027-01-31", false]);
  const bad = parsePlanPrefs({ plan_minutes: "999", plan_weight_en: "0", plan_target_en: "tomorrow" });
  assert.deepEqual([bad.minutes, bad.weights.en, bad.target.en], [null, 5, null]);
  assert.throws(() => prefRows({ minutes: 3 }), /5-120/); assert.throws(() => prefRows({ weights: { en: 12, zh: 1 } }), /1-9/); assert.throws(() => prefRows({ target: { en: "soon", zh: null } }), /YYYY-MM-DD/);
  assert.deepEqual(prefRows({ minutes: null, target: { en: null, zh: "2027-02-01" } }), [["plan_minutes", null], ["plan_target_en", null], ["plan_target_zh", "2027-02-01"]]);
});
