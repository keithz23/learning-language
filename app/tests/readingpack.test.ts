import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { adapt } from "./fixtures.ts";
import * as R from "../src/lib/readingPack.ts";
import { bundledPackProblem, dictionaryCompatible } from "../src/lib/learningPack.ts";

const SQL = readFileSync(new URL("../../data/schema/reading.sql", import.meta.url), "utf8");
const H = "a".repeat(64);
const manifest = (o: any = {}) => JSON.stringify({ formatVersion: 1, packKind: "reading", schemaVersion: 1, packId: "fx-reading", packVersion: "1", locales: ["en", "zh"], fixture: true, redistributable: false,
  dictionaryPack: { packId: "fx-dict", minPackVersion: "1" }, sourceReleases: [], artifacts: [{ path: "reading.sqlite", sha256: H, bytes: 10 }], ...o });
const M = { packId: "fx-reading", packVersion: "1" };

function packDb() {
  const m = new DatabaseSync(":memory:");
  m.exec(SQL);
  m.exec(`INSERT INTO rd_meta VALUES('schema_version','1'),('pack_id','fx-reading'),('pack_version','1'),('fixture','true'),('redistributable','false')`);
  m.exec(`INSERT INTO source_release VALUES('r','fx','1',NULL,'TEST','synthetic',0,'h','2026-01-01'); INSERT INTO source_record VALUES('sr','r','k','p1')`);
  m.exec(`INSERT INTO topic(id,slug,language_code,title_en) VALUES('t1','family','en','Family life')`);
  const P = (id: string, slug: string, lang: string, title: string, scale: string | null, label: string | null, ord: number, unit: string, n: number, mins: number, topic: string | null) =>
    m.prepare("INSERT INTO passage(id,slug,language_code,title,topic_id,level_scale,level_label,curation_label,unit_kind,unit_count,est_minutes,source_record_id,review_status,reviewed_by,reviewed_on,order_no) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'sr','approved','tester','2026-12-19',?)")
      .run(id, slug, lang, title, topic, scale, label, scale === "reading-curated" ? "Reading (curated)" : null, unit, n, mins, ord);
  P("p1", "mother", "en", "My mother", "reading-curated", "A1", 1, "word", 18, 1, "t1");
  P("p2", "xue", "zh", "我的學校", null, null, 2, "char", 160, 2, null);
  P("p3", "official", "en", "Sourced level", "fx", "B1", 3, "word", 250, 2, null);
  const S = (p: string, o: number, para: number, text: string, tr?: string) =>
    m.prepare("INSERT INTO sentence(passage_id,ord,para_no,text,translation_text,translation_lang,translation_evidence) VALUES (?,?,?,?,?,?,?)").run(p, o, para, text, tr ?? null, tr ? "vi" : null, tr ? "reviewed" : null);
  S("p1", 0, 0, "My mother is a teacher."); S("p1", 1, 0, "She works at a school.", "Bà ấy làm ở trường."); S("p1", 2, 1, "I like her.");
  S("p2", 0, 0, "我喜歡我的學校。"); S("p3", 0, 0, "Some text here.");
  m.exec(`INSERT INTO passage_vocab(passage_id,sentence_ord,ord,surface,lexeme_ref,evidence,reviewed_by,reviewed_on) VALUES('p1',0,0,'mother','e1','reviewed','tester','2026-12-19'),('p1',1,0,'school','e2','reviewed','tester','2026-12-19')`);
  m.exec(`INSERT INTO question(passage_id,ord,kind,prompt,explanation,sentence_ord,evidence,reviewed_by,reviewed_on) VALUES('p1',0,'mcq','Job?','She is a teacher.',0,'reviewed','tester','2026-12-19'),('p1',1,'cloze','She works at a ____.','Second sentence.',1,'reviewed','tester','2026-12-19')`);
  m.exec(`INSERT INTO choice VALUES('p1',0,0,'Teacher',1),('p1',0,1,'Doctor',0),('p1',1,0,'school',1)`);
  return m;
}

test("reading manifest: valid parses; every malformed variant is refused", () => {
  assert.equal(R.parseReadingManifest(manifest()).packId, "fx-reading");
  for (const bad of ["{", "[]", "null", manifest({ packKind: "learning" }), manifest({ extra: 1 }), manifest({ formatVersion: 2 }), manifest({ schemaVersion: 2 }), manifest({ packId: "../x" }),
    manifest({ packVersion: ".tmp" }), manifest({ fixture: 1 }), manifest({ artifacts: [] }), manifest({ artifacts: [{ path: "learning.sqlite", sha256: H, bytes: 1 }] }),
    manifest({ artifacts: [{ path: "reading.sqlite", sha256: "xyz", bytes: 1 }] }), manifest({ artifacts: [{ path: "reading.sqlite", sha256: H, bytes: R.MAX_READING_DB_BYTES + 1 }] }), manifest({ dictionaryPack: {} })])
    assert.throws(() => R.parseReadingManifest(bad), R.ReadingPackError, bad.slice(0, 60));
});

test("a reading manifest reuses the learning-pack dictionary and bundling gates", () => {
  const m = R.parseReadingManifest(manifest());
  assert.ok(dictionaryCompatible(m, { packId: "fx-dict-device", packVersion: "5" }));
  assert.ok(!dictionaryCompatible(m, { packId: "other", packVersion: "5" }));
  assert.match(bundledPackProblem(m)!, /fixture/);
  assert.match(bundledPackProblem({ ...m, fixture: false })!, /non-redistributable/);
  assert.equal(bundledPackProblem({ ...m, fixture: false, redistributable: true }), null);
});

test("checkReadingDb accepts a good pack and refuses extra tables, meta mismatch and unapproved content", async () => {
  const m = R.parseReadingManifest(manifest());
  await R.checkReadingDb(adapt(packDb()), m);
  const extra = packDb(); extra.exec("CREATE TABLE sneaky(x)");
  await assert.rejects(R.checkReadingDb(adapt(extra), m), /unexpected tables/);
  const meta = packDb(); meta.exec("UPDATE rd_meta SET value='false' WHERE key='fixture'");
  await assert.rejects(R.checkReadingDb(adapt(meta), m), /rd_meta/);
  await assert.rejects(R.checkReadingDb(adapt(packDb()), R.parseReadingManifest(manifest({ packVersion: "2" }))), /rd_meta/);
  // The schema refuses a pending passage; a hand-built database without that CHECK is still caught at runtime.
  const loose = (sql: string, extra: string) => {
    const d = new DatabaseSync(":memory:");
    d.exec(sql);
    d.exec(`INSERT INTO rd_meta VALUES('schema_version','1'),('pack_id','fx-reading'),('pack_version','1'),('fixture','true'),('redistributable','false')`);
    d.exec(`INSERT INTO source_release VALUES('r','fx','1',NULL,'T','s',0,'h','d'); INSERT INTO source_record VALUES('sr','r','k',NULL)`);
    d.exec(`INSERT INTO passage(id,slug,language_code,title,unit_kind,unit_count,est_minutes,source_record_id,review_status,reviewed_by,reviewed_on) VALUES('p','s','en','t','word',1,1,'sr','${extra}','x','2026-01-01')`);
    d.exec(`INSERT INTO sentence(passage_id,ord,para_no,text) VALUES('p',0,0,'hello world')`);
    return d;
  };
  await assert.rejects(R.checkReadingDb(adapt(loose(SQL.replace("CHECK(review_status='approved')", ""), "pending")), m), /not approved/);
  const v = loose(SQL.replace("evidence TEXT NOT NULL CHECK(evidence IN ('source','mapped','reviewed')),", "evidence TEXT NOT NULL,"), "approved");
  v.exec(`INSERT INTO passage_vocab(passage_id,sentence_ord,ord,surface,lexeme_ref,evidence) VALUES('p',0,0,'hello','x','inferred')`);
  await assert.rejects(R.checkReadingDb(adapt(v), m), /vocabulary evidence/);
  const q = loose(SQL.replace("evidence TEXT NOT NULL CHECK(evidence IN ('source','reviewed')),\n  source_record_id", "evidence TEXT NOT NULL,\n  source_record_id"), "approved");
  q.exec(`INSERT INTO question(passage_id,ord,kind,prompt,explanation,evidence) VALUES('p',0,'mcq','a','b','generated')`);
  await assert.rejects(R.checkReadingDb(adapt(q), m), /question evidence/);
});

test("listPassages: language filter, order, level labels never pose as official, reading time and length", async () => {
  const db = adapt(packDb());
  const all = await R.listPassages(db, M);
  assert.deepEqual(all.map((p) => p.slug), ["mother", "xue", "official"]);
  assert.deepEqual((await R.listPassages(db, M, "zh")).map((p) => p.slug), ["xue"]);
  const [mother, xue, official] = all;
  assert.equal(R.passageLevelText(mother), "Reading (curated) A1");
  assert.ok(mother.curated);
  assert.equal(R.passageLevelText(xue), null);
  assert.equal(R.passageLevelText(official), "fx B1");
  assert.ok(!official.curated);
  assert.equal(mother.topicTitle, "Family life");
  assert.equal(R.readingTimeText(mother.estMinutes), "about 1 min");
  assert.equal(R.lengthText(mother), "18 words");
  assert.equal(R.lengthText(xue), "160 characters");
  assert.equal(mother.packId, "fx-reading");
});

test("passageParagraphs groups sentences by paragraph; translations only when stored", async () => {
  const db = adapt(packDb());
  const paras = await R.passageParagraphs(db, "p1");
  assert.equal(paras.length, 2);
  assert.deepEqual(paras[0].map((s) => s.text), ["My mother is a teacher.", "She works at a school."]);
  assert.equal(paras[0][0].translation, null);
  assert.equal(paras[0][1].translation?.evidence, "reviewed");
  assert.deepEqual(paras[1].map((s) => s.ord), [2]);
  assert.deepEqual(await R.passageParagraphs(db, "nope"), []);
});

test("vocabulary, questions with choices, and provenance", async () => {
  const db = adapt(packDb());
  assert.deepEqual((await R.passageVocab(db, "p1")).map((v) => [v.sentenceOrd, v.surface, v.lexemeRef]), [[0, "mother", "e1"], [1, "school", "e2"]]);
  const qs = await R.passageQuestions(db, "p1");
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[0].choices, [{ text: "Teacher", correct: true }, { text: "Doctor", correct: false }]);
  assert.equal(qs[1].kind, "cloze");
  const src = await R.passageSource(db, "p1");
  assert.equal(src?.license, "TEST");
  assert.equal(src?.locator, "p1");
  assert.equal(await R.passageSource(db, "nope"), null);
});
