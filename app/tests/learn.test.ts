import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as L from "../src/lib/learn.ts";

import { adapt, fixture, save, userDb } from "./fixtures.ts";

test("fnv1a is stable and spreads", () => {
  assert.equal(L.fnv1a("a"), L.fnv1a("a"));
  assert.notEqual(L.fnv1a("a"), L.fnv1a("b"));
  assert.equal(L.fnv1a(""), 0x811c9dc5);
});

test("isNoiseGloss recognises pointers and surnames, not meanings", () => {
  for (const t of ["surname Lin", "variant of 百[bai3]", "old variant of 麵", "erhua variant of 沒準", "abbr. for 禮記", "see also 絲綢之路", "see 笨嘴拙舌[ben4]"]) assert.ok(L.isNoiseGloss(t), t);
  for (const t of ["cup", "to see", "seed", "white", "variant", "surnames are common"]) assert.ok(!L.isNoiseGloss(t), t);
});

test("levelCounts counts per level with the stored scale (C1 is Octanove, not CEFR-J)", async () => {
  const c = adapt(fixture());
  const r = await L.levelCounts(c);
  assert.deepEqual([r.A1.count, r.A2.count, r.B1.count, r.C1.count], [5, 1, 0, 1]);
  assert.equal(r.A1.scale, "CEFR-J");
  assert.equal(r.C1.scale, "CEFR-J-Octanove");
});

test("browseEnglish: alphabetical, case-insensitive, paged without gaps or repeats, pos filter", async () => {
  const c = adapt(fixture());
  const p1 = await L.browseEnglish(c, { level: "A1", limit: 2 });
  assert.deepEqual(p1.items.map((x) => x.lemma), ["ant", "apple"]);
  const p2 = await L.browseEnglish(c, { level: "A1", limit: 2, after: p1.next });
  const p3 = await L.browseEnglish(c, { level: "A1", limit: 2, after: p2.next });
  assert.deepEqual([...p1.items, ...p2.items, ...p3.items].map((x) => x.lemma), ["ant", "apple", "Banana", "cat", "run"]);
  assert.equal(p3.next, null);
  assert.deepEqual((await L.browseEnglish(c, { level: "A1", pos: "verb", limit: 10 })).items.map((x) => x.lemma), ["run"]);
  assert.deepEqual((await L.englishPosAtLevel(c, "A1")).map((r) => ({ ...r })), [{ pos: "noun", n: 4 }, { pos: "verb", n: 1 }]);
});

test("browseChinese: by initial, noise hidden by default and shown on request, paging stable", async () => {
  const c = adapt(fixture());
  const hid = await L.browseChinese(c, { initial: "b", limit: 50 });
  assert.deepEqual(hid.items.map((x) => x.id), ["z3", "z6", "z1", "z2"]); // bai2, bai3 ke1.., bei1, bei1 zi5 ; surname/variant hidden
  const all = await L.browseChinese(c, { initial: "B", showAll: true, limit: 50 });
  assert.deepEqual(all.items.map((x) => x.id).sort(), ["z1", "z2", "z3", "z4", "z5", "z6"]);
  const a = await L.browseChinese(c, { initial: "b", limit: 2 });
  const b = await L.browseChinese(c, { initial: "b", limit: 2, after: a.next });
  assert.deepEqual([...a.items, ...b.items].map((x) => x.id), ["z3", "z6", "z1", "z2"]);
  assert.deepEqual((await L.browseChinese(c, { initial: "1", limit: 5 })).items, []); // hostile initial
  assert.deepEqual((await L.browseChinese(c, { initial: "b'; --", limit: 5 })).items, []);
});

test("planLesson level: deterministic, level-only, excludes saved words, shows no invented meaning", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  const a = await L.planLesson(c, db, { lang: "en", source: { kind: "level", level: "A1" }, count: 3 });
  const b = await L.planLesson(c, db, { lang: "en", source: { kind: "level", level: "A1" }, count: 3 });
  assert.deepEqual(a.items.map((x) => x.lemma), b.items.map((x) => x.lemma));
  assert.equal(a.items.length, 3);
  assert.ok(a.items.every((x) => x.level?.label === "A1" && x.glosses.length === 0 && x.readings.length === 0));
  save(u, "en", a.items[0].lexemeId);
  const c2 = await L.planLesson(c, db, { lang: "en", source: { kind: "level", level: "A1" }, count: 10 });
  assert.equal(c2.items.length, 4);
  assert.ok(!c2.items.some((x) => x.lexemeId === a.items[0].lexemeId));
  assert.ok(c2.orderNote.includes("fixed pseudo-random"));
  assert.ok(c2.orderNote.includes("not matched to the CEFR-J sense"), "definitions are not claimed to match the CEFR-J sense");
});

test("planLesson: saved words of the other language do not hide words (independent per language)", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  save(u, "zh", "e1"); // same ref string saved under zh must not remove the English word
  const r = await L.planLesson(c, db, { lang: "en", source: { kind: "level", level: "A1" }, count: 10 });
  assert.ok(r.items.some((x) => x.lexemeId === "e1"));
  await assert.rejects(L.planLesson(c, db, { lang: "zh", source: { kind: "level", level: "A1" }, count: 1 }));
});

test("planLesson ids (zh): picked words get readings and verified glosses only; level stays null; no automatic zh lesson", async () => {
  const c = adapt(fixture()); const { db } = await userDb();
  const r = await L.planLesson(c, db, { lang: "zh", source: { kind: "ids", ids: ["z6", "z4", "z1"], origin: "my picks" }, count: 10 });
  assert.deepEqual(r.items.map((x) => x.lexemeId), ["z6", "z4", "z1"]);
  assert.deepEqual(r.items[0].glosses, ["encyclopedia"]); // the unverified gloss is never shown
  assert.deepEqual(r.items[2].readings, ["bēi"]);
  assert.ok(r.items.every((x) => x.level === null));
});

test("planLesson ids keeps order, drops saved and unknown ids", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  save(u, "zh", "z2");
  const r = await L.planLesson(c, db, { lang: "zh", source: { kind: "ids", ids: ["z2", "z7", "nope", "z1"], origin: "approved lesson" }, count: 5 });
  assert.deepEqual(r.items.map((x) => x.lexemeId), ["z7", "z1"]);
  assert.equal(r.items[0].origin, "approved lesson");
});

test("englishLevelProgress counts saved words per level", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  save(u, "en", "e1"); save(u, "en", "e5");
  const p = await L.englishLevelProgress(c, db);
  assert.deepEqual(p.A1, { saved: 1, total: 5 });
  assert.deepEqual(p.A2, { saved: 1, total: 1 });
  assert.deepEqual(p.B1, { saved: 0, total: 0 });
});

test("exerciseFor and checkSpelling", () => {
  const item = (glosses: string[]) => ({ lexemeId: "x", lang: "en", lemma: "Apple", pos: null, readings: [], glosses, level: null, origin: "" }) as L.LessonItem;
  assert.equal(L.exerciseFor(item([])), "spell");
  assert.equal(L.exerciseFor(item(["fruit"])), "reveal");
  assert.ok(L.checkSpelling("  apple ", "Apple"));
  assert.ok(!L.checkSpelling("appel", "Apple"));
  assert.ok(!L.checkSpelling("", "Apple"));
});

const PACK = new URL("../../processed/phase0-real-device/20261219/content.sqlite", import.meta.url);
const real = existsSync(PACK);
const rt = real ? test : test.skip;
if (!real) console.log("NOT RUN: real device pack not found (learn real-data tests skipped)");
const openReal = () => adapt(new DatabaseSync(PACK.pathname, { readOnly: true }));

rt("real pack: level counts equal the verified numbers", async () => {
  const r = await L.levelCounts(openReal());
  assert.deepEqual(EN_COUNTS(r), [1164, 1411, 2446, 2778, 1064, 990]);
  assert.equal(r.A1.scale, "CEFR-J");
  assert.equal(r.C2.scale, "CEFR-J-Octanove");
});
const EN_COUNTS = (r: Awaited<ReturnType<typeof L.levelCounts>>) => L.EN_LEVELS.map((l) => r[l].count);

rt("real pack: A1 browse pages cover every A1 word exactly once", async () => {
  const c = openReal(); const seen: string[] = []; let after: string | null = null;
  do { const p = await L.browseEnglish(c, { level: "A1", limit: 200, after }); seen.push(...p.items.map((x) => x.id)); after = p.next; } while (after);
  assert.equal(seen.length, 1164);
  assert.equal(new Set(seen).size, 1164);
});

rt("real pack: a 10-word A1 lesson is deterministic, distinct, unsaved-only and has no invented meaning", async () => {
  const c = openReal(); const { db } = await userDb();
  const t0 = Date.now();
  const a = await L.planLesson(c, db, { lang: "en", source: { kind: "level", level: "A1" }, count: 10 });
  const ms = Date.now() - t0;
  const b = await L.planLesson(c, db, { lang: "en", source: { kind: "level", level: "A1" }, count: 10 });
  assert.equal(a.items.length, 10);
  assert.equal(new Set(a.items.map((x) => x.lexemeId)).size, 10);
  assert.deepEqual(a.items.map((x) => x.lexemeId), b.items.map((x) => x.lexemeId));
  assert.ok(a.items.every((x) => x.lang === "en" && x.level?.label === "A1" && x.glosses.length === 0 && x.readings.length === 0));
  console.log(`  real-pack A1 lesson planned in ${ms} ms`);
});

rt("real pack: Chinese picks hydrate with pinyin and verified glosses, no level", async () => {
  const c = openReal(); const { db } = await userDb();
  const hits = (await L.browseChinese(c, { initial: "p", limit: 8 })).items.map((x) => x.id);
  const r = await L.planLesson(c, db, { lang: "zh", source: { kind: "ids", ids: hits, origin: "my picks" }, count: 8 });
  assert.equal(r.items.length, 8);
  for (const x of r.items) { assert.ok(x.glosses.length > 0 && x.readings.length > 0, x.lemma); assert.equal(x.level, null); }
});

rt("real pack: noise filter on the whole initial b: hidden share is plausible and every hidden entry has only pointer/surname glosses", async () => {
  const c = openReal();
  const all = await L.browseChinese(c, { initial: "b", showAll: true, limit: 100000 });
  const vis = await L.browseChinese(c, { initial: "b", limit: 100000 });
  const hidden = all.items.length - vis.items.length;
  console.log(`  initial b: ${all.items.length} entries, ${hidden} hidden as noise`);
  assert.ok(hidden > 0 && hidden < all.items.length * 0.5);
  const visIds = new Set(vis.items.map((x) => x.id));
  const sample = all.items.filter((x) => !visIds.has(x.id)).slice(0, 200);
  for (const x of sample) {
    const g = (await c.getAllAsync("SELECT g.text FROM sense s JOIN gloss g ON g.sense_id=s.id WHERE s.lexeme_id=?", [x.id])).map((r: any) => r.text);
    assert.ok(g.length > 0 && g.every(L.isNoiseGloss), `${x.lemma}: ${g.join(" | ")}`);
  }
});

test("English definitions: in sense.definition, ordered, kept apart from glosses, shown on items and search hits", async () => {
  const m = fixture();
  const ins = m.prepare("INSERT INTO sense(id,lexeme_id,source_record_id,source_sense_key,definition,definition_language) VALUES (?,?,'sr',?,?,?)");
  ins.run("d2", "e1", "001|b", "second sense", "en");
  ins.run("d1", "e1", "000|a", "first sense", "en");
  ins.run("d3", "e1", "002|c", "third sense", "en");
  ins.run("dv", "e3", "000|v", "định nghĩa", "vi"); // another language is never shown as an English definition
  ins.run("dn", "e3", "001|n", null, "en");
  const c = adapt(m);
  const items = await L.hydrate(c, ["e1", "e3", "e2"], "t");
  assert.deepEqual(items.map((i) => i.definitions), [["first sense", "second sense"], [], []]);
  assert.deepEqual(items.map((i) => i.glosses), [[], [], []], "definitions are never copied into glosses");
  assert.equal(L.exerciseFor(items[0]), "reveal");
  assert.equal(L.exerciseFor(items[1]), "spell");
  const { search } = await import("../src/lib/contentDb.ts");
  const hit = (await search(c, "apple")).find((h) => h.id === "e1")!;
  assert.equal(hit.definition, "first sense");
  assert.deepEqual(hit.preview, []);
  assert.equal((await search(c, "cat")).find((h) => h.id === "e3")!.definition, null);
});

rt("real pack: English definitions are present, ordered, separate from glosses and cover most levelled words", async () => {
  const c = openReal();
  const ids = (await c.getAllAsync("SELECT id FROM lexeme WHERE language_code='en' AND lookup_key IN ('apple','run','good')")) as { id: string }[];
  const items = await L.hydrate(c, ids.map((r) => r.id), "t");
  assert.ok(items.length >= 3);
  for (const it of items) {
    assert.ok(it.definitions.length >= 1 && it.definitions.length <= 2, it.lemma);
    assert.deepEqual(it.glosses, [], "English definitions are not translations");
  }
  const none = (await c.getFirstAsync("SELECT COUNT(*) AS n FROM sense WHERE definition_language='en' AND definition IS NOT NULL AND lexeme_id IN (SELECT id FROM lexeme WHERE language_code='zh')")) as { n: number };
  assert.equal(none.n, 0, "no English definition is attached to a Chinese entry");
  const cov = (await c.getFirstAsync(
    `SELECT COUNT(DISTINCT l.id) AS total, COUNT(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM sense s WHERE s.lexeme_id=l.id AND s.definition_language='en') THEN l.id END) AS withdef
       FROM lexeme l JOIN level_assignment la ON la.lexeme_id=l.id WHERE l.language_code='en'`)) as { total: number; withdef: number };
  assert.ok(cov.withdef / cov.total > 0.9, `coverage ${cov.withdef}/${cov.total}`);
});
