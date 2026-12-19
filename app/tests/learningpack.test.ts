import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { adapt, fixture } from "./fixtures.ts";
import * as P from "../src/lib/learningPack.ts";

const SQL = readFileSync(new URL("../../data/schema/learning.sql", import.meta.url), "utf8");
const H = "a".repeat(64);
const manifest = (o: any = {}) => JSON.stringify({ formatVersion: 1, packKind: "learning", schemaVersion: 1, packId: "fx-learning", packVersion: "1", locales: ["en"], fixture: true, redistributable: false,
  dictionaryPack: { packId: "fx-dict", minPackVersion: "1" }, sourceReleases: [], artifacts: [{ path: "learning.sqlite", sha256: H, bytes: 10 }], ...o });

function packDb() {
  const m = new DatabaseSync(":memory:");
  m.exec(SQL);
  m.exec(`INSERT INTO lp_meta VALUES('schema_version','1'),('pack_id','fx-learning'),('pack_version','1'),('fixture','true'),('redistributable','false')`);
  m.exec(`INSERT INTO source_release VALUES('r','fx','1',NULL,'TEST','synthetic',0,'h','2026-01-01'); INSERT INTO source_record VALUES('sr','r','k',NULL)`);
  m.exec(`INSERT INTO topic(id,slug,language_code,title_en) VALUES('t1','family','en','Family life')`);
  m.exec(`INSERT INTO lesson(id,slug,language_code,title_en,level_scale,level_label,curation_label,topic_id) VALUES('l1','starter-family','en','Family','starter-curated','A1','Starter (curated)','t1'),('l2','empty','en','Empty',NULL,NULL,NULL,NULL),('l3','official','en','Source level','fx','B1',NULL,NULL)`);
  const item = (l: string, ord: number, ref: string, ev: string) =>
    m.prepare("INSERT INTO lesson_item(lesson_id,ord,lexeme_ref,evidence,rule_id,source_record_id,reviewed_by,reviewed_on) VALUES (?,?,?,?,?,?,?,?)")
      .run(l, ord, ref, ev, ev === "mapped" ? "exact-label" : null, ev === "source" || ev === "mapped" ? "sr" : null, ev === "reviewed" ? "tester" : null, ev === "reviewed" ? "2026-12-19" : null);
  item("l1", 0, "e1", "reviewed"); item("l1", 1, "old-ref", "reviewed"); item("l1", 2, "gone", "reviewed");   item("l3", 0, "e3", "mapped");
  return m;
}

test("manifest: valid parses; every malformed variant is refused", () => {
  const ok = P.parseLearningManifest(manifest());
  assert.equal(ok.packId, "fx-learning");
  for (const bad of ["{", "[]", "null", manifest({ packKind: "dictionary" }), manifest({ extra: 1 }), manifest({ formatVersion: 2 }), manifest({ schemaVersion: 2 }),
    manifest({ packId: "../x" }), manifest({ packVersion: ".tmp" }), manifest({ fixture: "yes" }), manifest({ artifacts: [] }),
    manifest({ artifacts: [{ path: "../learning.sqlite", sha256: H, bytes: 1 }] }), manifest({ artifacts: [{ path: "learning.sqlite", sha256: "xyz", bytes: 1 }] }),
    manifest({ artifacts: [{ path: "learning.sqlite", sha256: H, bytes: -1 }] }), manifest({ artifacts: [{ path: "learning.sqlite", sha256: H, bytes: P.MAX_LEARNING_DB_BYTES + 1 }] }),
    manifest({ artifacts: [{ path: "learning.sqlite", sha256: H, bytes: 1 }, { path: "x.sqlite", sha256: H, bytes: 1 }] }), manifest({ dictionaryPack: {} })])
    assert.throws(() => P.parseLearningManifest(bad), P.LearningPackError, bad.slice(0, 60));
});

test("dictionaryCompatible: device suffix, minimum version, wrong dictionary", () => {
  const m = P.parseLearningManifest(manifest());
  assert.ok(P.dictionaryCompatible(m, { packId: "fx-dict", packVersion: "1" }));
  assert.ok(P.dictionaryCompatible(m, { packId: "fx-dict-device", packVersion: "20261218" }));
  assert.ok(!P.dictionaryCompatible(m, { packId: "fx-dict", packVersion: "0" }));
  assert.ok(!P.dictionaryCompatible(m, { packId: "other-device", packVersion: "9" }));
  const named = P.parseLearningManifest(manifest({ dictionaryPack: { packId: "fx-dict", minPackVersion: "v2" } }));
  assert.ok(!P.dictionaryCompatible(named, { packId: "fx-dict", packVersion: "v1" }));
});

test("checkLearningDb accepts a good pack and refuses extra tables, meta mismatch and unshowable evidence", async () => {
  const m = P.parseLearningManifest(manifest());
  await P.checkLearningDb(adapt(packDb()), m);
  const extra = packDb(); extra.exec("CREATE TABLE sneaky(x)");
  await assert.rejects(P.checkLearningDb(adapt(extra), m), /unexpected tables/);
  const meta = packDb(); meta.exec("UPDATE lp_meta SET value='false' WHERE key='fixture'");
  await assert.rejects(P.checkLearningDb(adapt(meta), m), /lp_meta/);
  const inf = packDb(); inf.exec("INSERT INTO lesson_item(lesson_id,ord,lexeme_ref,evidence) VALUES('l1',9,'e4','inferred')");
  await assert.rejects(P.checkLearningDb(adapt(inf), m), /may not be shown/);
  const other = P.parseLearningManifest(manifest({ packVersion: "2" }));
  await assert.rejects(P.checkLearningDb(adapt(packDb()), other), /lp_meta/);
});

test("listLessons hides lessons with no showable items and never presents a curated level as an official scale", async () => {
  const db = adapt(packDb());
  const all = await P.listLessons(db, "en");
  assert.deepEqual(all.map((l) => [l.slug, l.items]), [["official", 1], ["starter-family", 3]]);
  const fam = all.find((l) => l.slug === "starter-family")!;
  assert.equal(P.lessonLevelText(fam), "Starter (curated) A1");
  assert.ok(!/CEFR|TOCFL|TBCL|TOEIC/i.test(P.lessonLevelText(fam)!));
  assert.equal(P.lessonLevelText(all.find((l) => l.slug === "official")!), "B1");
  assert.deepEqual(await P.listLessons(db, "zh"), []);
});

test("lessonItems: ordered, follows redirects, skips unresolved refs and counts them, never returns unshowable evidence", async () => {
  const c = fixture();
  c.exec("INSERT INTO content_redirect VALUES('old-ref','e2')");
  const pm = packDb(); pm.exec("INSERT INTO lesson_item(lesson_id,ord,lexeme_ref,evidence) VALUES('l1',9,'e4','inferred')");
  const r = await P.lessonItems(adapt(pm), adapt(c), "l1");
  assert.deepEqual(r.items.map((i) => i.lexemeId), ["e1", "e2"]);
  assert.equal(r.unresolved, 1); // "gone"
  assert.equal(P.evidenceText(r.items[0]), "Reviewed by tester on 2026-12-19");
  assert.equal(P.evidenceText({ evidence: "mapped", reviewedBy: null, reviewedOn: null }), "From a source topic tag");
});

import { readdirSync, readFileSync as rf, statSync } from "node:fs";
test("guard: the app never reads the human-review CSVs (pending content cannot reach a screen)", () => {
  const walk = (d: URL): string[] => readdirSync(d).flatMap((n) => { const u = new URL(n + (statSync(new URL(n, d)).isDirectory() ? "/" : ""), d); return statSync(u).isDirectory() ? walk(u) : [u.pathname]; });
  const files = walk(new URL("../src/", import.meta.url)).filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.length > 20);
  for (const f of files) assert.ok(!/curriculum\/|_candidates|starter_themes|topic_map/.test(rf(f, "utf8")), f);
});

test("bundled packs: fixtures and non-redistributable packs are refused; install/upgrade plan", () => {
  const base = { packId: "starter-en", packVersion: "2", fixture: false, redistributable: true } as P.LearningManifest;
  assert.equal(P.bundledPackProblem(base), null);
  assert.match(P.bundledPackProblem({ ...base, fixture: true })!, /fixture/);
  assert.match(P.bundledPackProblem({ ...base, redistributable: false })!, /non-redistributable/);
  assert.deepEqual(P.bundledLearningPlan([], "2"), { install: true, removeOlder: [] }, "fresh install");
  assert.deepEqual(P.bundledLearningPlan(["1"], "2"), { install: true, removeOlder: ["1"] }, "upgrade drops the older version");
  assert.deepEqual(P.bundledLearningPlan(["2"], "2"), { install: false, removeOlder: [] }, "already installed");
  assert.deepEqual(P.bundledLearningPlan(["3", "1"], "2"), { install: false, removeOlder: [] }, "a newer version exists: keep");
});
