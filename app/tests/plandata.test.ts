import test from "node:test";
import assert from "node:assert/strict";
import { userDb } from "./fixtures.ts";
import { DEFAULT_SETTINGS } from "../src/lib/logic.ts";
import { loadPlanPrefs, savePlanPrefs, todaysPlan, languageEvidence } from "../src/lib/planData.ts";
import { ensureCards } from "../src/lib/cards.ts";
import { recordAttempt, finishPractice } from "../src/lib/grammarProgress.ts";
import { saveListeningPosition } from "../src/lib/listening.ts";
import { savePosition } from "../src/lib/readingState.ts";
import type { ConceptSummary } from "../src/lib/grammarPack.ts";

const NOW = new Date("2026-12-21T09:00:00Z");
const concept = (id: string, order: number, lang: "en" | "zh", pre: string[] = []): ConceptSummary =>
  ({ id, key: `${lang}.${id}`, slug: id, lang, title: `T-${id}`, titleVi: id, levelLabel: "Foundation 1", curationLabel: "Grammar (curated)", order, estMinutes: 7, reviewStatus: "preview", prerequisites: pre, exercises: 6, packId: "p", fixture: true });
const concepts = [concept("a", 1, "en"), concept("b", 2, "en", ["a"]), concept("x", 1, "zh")];
const passages = [{ id: "p1", title: "Morning", lang: "en" as const }, { id: "p2", title: "Rain", lang: "en" as const }, { id: "z1", title: "早上", lang: "zh" as const }];

test("plan preferences persist in the existing settings table with safe defaults", async () => {
  const { db } = (await userDb()) as any;
  assert.deepEqual(await loadPlanPrefs(db), { focus: "balanced", langs: "both", first: "en", size: "normal" });
  await savePlanPrefs(db, { focus: "grammar", size: "short" });
  assert.deepEqual(await loadPlanPrefs(db), { focus: "grammar", langs: "both", first: "en", size: "short" });
});

test("evidence comes from existing tables: grammar sequence, reading/listening progress, languages stay separate", async () => {
  const { db } = (await userDb()) as any;
  const s = { ...DEFAULT_SETTINGS };
  let e = await languageEvidence(db, "en", { settings: s, now: NOW, passages, concepts });
  assert.deepEqual([e.nextGrammar?.id, e.nextGrammar?.continuing, e.reading?.id, e.listening?.id, e.dictationReady], ["a", false, "p1", "p1", null]);
  // finish lesson a with a good set -> b unlocks; a is not due yet
  await finishPractice(db, { lang: "en", conceptId: "a", conceptKey: "en.a", answers: Array(5).fill({ correct: true, graded: "auto" }), lesson: true, now: NOW });
  await savePosition(db, "pack", "p1", "en", 2, 5, NOW);
  await saveListeningPosition(db, "pack", "p1", "en", 3, 5, NOW);
  e = await languageEvidence(db, "en", { settings: s, now: NOW, passages, concepts });
  assert.deepEqual([e.nextGrammar?.id, e.reading?.id, e.reading?.continuing, e.listening?.id, e.listening?.continuing, e.dictationReady?.id], ["b", "p1", true, "p1", true, "p1"]);
  assert.deepEqual(e.dueGrammar, []);
  // a month later the grammar review is due
  const later = new Date(NOW.getTime() + 40 * 86400000);
  e = await languageEvidence(db, "en", { settings: s, now: later, passages, concepts });
  assert.deepEqual(e.dueGrammar.map((x) => x.id), ["a"]);
  // Chinese is untouched by all of it
  const z = await languageEvidence(db, "zh", { settings: s, now: NOW, passages, concepts });
  assert.deepEqual([z.nextGrammar?.id, z.reading?.id, z.dueGrammar, z.openMistakes], ["x", "z1", [], 0]);
});

test("mistakes and today's activity feed the plan; the plan is built from them", async () => {
  const { db } = (await userDb()) as any;
  for (let i = 0; i < 3; i++) await recordAttempt(db, { kind: "grammar", sourceId: "a", key: "k" + i, lang: "en", conceptId: "a", type: "fill", prompt: "q", outcome: { correct: false, graded: "auto", given: "x", expected: ["y"], category: "incorrect", explanationVi: "e", checklistVi: null } }, NOW);
  await db.runAsync("INSERT INTO study_session(id,language_code,activity,started_at_utc,duration_seconds) VALUES ('s1','en','reading',?,60)", [NOW.toISOString()]);
  const { plan } = await todaysPlan(db, { settings: { ...DEFAULT_SETTINGS }, now: new Date(NOW.getTime() + 3600000), passages, concepts, prefs: { focus: "balanced", langs: "en", first: "en", size: "extended" } });
  const m = plan.items.find((i) => i.kind === "mistakes");
  assert.ok(m, "three open mistakes produce a retry item");
  assert.match(m!.reason, /3 open mistakes/);
  assert.equal(plan.items.find((i) => i.kind === "reading")?.done, true, "reading was done today");
  assert.ok(plan.items.every((i) => i.lang === "en"));
  await ensureCards(db, "en", null, NOW); // no deck: harmless
});
