import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dedupeConcepts, GrammarPackError, nextConcept, parseGrammarManifest, provenanceText, safeList, unmetPrerequisites, type ConceptSummary } from "../src/lib/grammarPack.ts";
import { parseExercise, type ExerciseRow } from "../src/lib/exerciseEngine.ts";

const M = { formatVersion: 1, packKind: "grammar", schemaVersion: 1, packId: "grammar-x", packVersion: "1", languages: ["en"], fixture: true, redistributable: false,
  dictionaryPack: { packId: "d", minPackVersion: "1" }, readingPack: null, artifacts: [{ path: "grammar.sqlite", sha256: "a".repeat(64), bytes: 10 }] };
const bad = (patch: object, re: RegExp) => assert.throws(() => parseGrammarManifest(JSON.stringify({ ...M, ...patch })), (e: any) => e instanceof GrammarPackError && re.test(e.message));

test("manifest: strict keys, kind, versions, safe names, languages, one artifact", () => {
  const ok = parseGrammarManifest(JSON.stringify(M));
  assert.deepEqual([ok.packId, ok.fixture, ok.readingPack, ok.artifact.bytes], ["grammar-x", true, null, 10]);
  bad({ packKind: "audio" }, /not a grammar pack/);
  bad({ formatVersion: 2 }, /unsupported/);
  bad({ schemaVersion: 2 }, /unsupported/);
  bad({ packId: "../x" }, /unsafe/);
  bad({ languages: [] }, /languages/);
  bad({ languages: ["fr"] }, /languages/);
  bad({ fixture: "yes" }, /booleans/);
  bad({ dictionaryPack: null }, /dictionaryPack/);
  bad({ artifacts: [] }, /exactly one artifact/);
  bad({ artifacts: [{ path: "x.sqlite", sha256: "a".repeat(64), bytes: 1 }] }, /exactly one artifact/);
  bad({ artifacts: [{ path: "grammar.sqlite", sha256: "zz", bytes: 1 }] }, /exactly one artifact/);
  bad({ artifacts: [{ path: "grammar.sqlite", sha256: "a".repeat(64), bytes: 1e9 }] }, /too large/);
  assert.throws(() => parseGrammarManifest(JSON.stringify({ ...M, extra: 1 })), /keys/);
  assert.throws(() => parseGrammarManifest("{"), /JSON/);
  assert.equal(parseGrammarManifest(JSON.stringify({ ...M, readingPack: { packId: "r", minPackVersion: "1" } })).readingPack?.packId, "r");
});

const c = (id: string, order: number, pre: string[] = [], status: "approved" | "preview" = "preview", extra: object = {}): ConceptSummary & { packVersion?: string } =>
  ({ id, key: "en." + id, slug: id, lang: "en", title: id, titleVi: id, levelLabel: "Foundation 1", curationLabel: "Grammar (curated)", order, estMinutes: 5, reviewStatus: status, prerequisites: pre, exercises: 6, packId: "p", fixture: true, ...extra });

test("an approved copy beats a preview copy; otherwise the later pack version wins", () => {
  const r = dedupeConcepts([c("a", 1, [], "preview", { packVersion: "2" }), c("a", 1, [], "approved", { packVersion: "1" }), c("b", 2, [], "preview", { packVersion: "1" }), c("b", 2, [], "preview", { packVersion: "3" })]);
  const by = Object.fromEntries(r.map((x) => [x.id, x]));
  assert.deepEqual([by.a.reviewStatus, by.a.packVersion, by.b.packVersion], ["approved", "1", "3"]);
});

test("next lesson: continue an opened one, else the first whose prerequisites are all completed", () => {
  const all = [c("a", 1), c("b", 2, ["a"]), c("c", 3, ["a"]), c("d", 4, ["b", "c"])];
  const p = (o: Record<string, [boolean, boolean]>) => new Map(Object.entries(o).map(([k, [opened, completed]]) => [k, { opened, completed }]));
  assert.equal(nextConcept(all, p({})).next?.id, "a");
  assert.deepEqual(nextConcept(all, p({ a: [true, true] })).next?.id, "b");
  assert.deepEqual(nextConcept(all, p({ a: [true, true], c: [true, false] })), { next: all[2], continuing: true, blocked: false });
  assert.equal(nextConcept(all, p({ a: [true, true], b: [true, true] })).next?.id, "c");
  assert.equal(nextConcept(all, p({ a: [true, true], b: [true, true], c: [true, true] })).next?.id, "d");
  assert.deepEqual(nextConcept(all, p({ a: [true, true], b: [true, true], c: [true, true], d: [true, true] })), { next: null, continuing: false, blocked: false });
  // a prerequisite that is not installed does not block
  assert.equal(nextConcept([c("x", 1, ["missing"])], p({})).next?.id, "x");
  // every remaining lesson waits on something that is not done and nothing is in progress
  const cyc = [c("m", 1, ["n"]), c("n", 2, ["m"])];
  assert.deepEqual([nextConcept(cyc, p({})).next, nextConcept(cyc, p({})).blocked], [null, true]);
  assert.deepEqual(unmetPrerequisites(all[3], all, p({ b: [true, true] })).map((x) => x.id), ["c"]);
});

test("provenance text never calls a draft reviewed; bad JSON lists become empty", () => {
  assert.match(provenanceText({ reviewStatus: "preview", fixture: true }), /UNREVIEWED/);
  assert.equal(provenanceText({ reviewStatus: "approved", fixture: false }), "Reviewed by a person.");
  assert.deepEqual(safeList("{"), []);
  assert.deepEqual(safeList('{"a":1}'), []);
  assert.deepEqual(safeList("[1,2]"), [1, 2]);
});

// ---- the real preview pack, when it has been built on this machine
const dir = new URL("../../processed/grammar-preview-store/grammar-draft-preview/", import.meta.url).pathname;
const latest = existsSync(dir) ? (await import("node:fs")).readdirSync(dir).sort().pop() : null;
test("the built preview pack parses with the app rules and every exercise is playable", { skip: !latest }, () => {
  const base = dir + latest + "/";
  const m = parseGrammarManifest(readFileSync(base + "manifest.json", "utf8"));
  assert.equal(m.fixture, true);
  const db = new DatabaseSync(base + "grammar.sqlite", { readOnly: true });
  const rows = db.prepare("SELECT e.id, e.ex_key, e.type, e.stage, e.prompt, e.prompt_vi, e.data_json, e.explanation_vi, e.self_assess, c.language_code AS lang FROM exercise e JOIN concept c ON c.id = e.concept_id").all() as any[];
  assert.ok(rows.length >= 150);
  for (const r of rows) assert.ok(parseExercise(r as ExerciseRow, r.lang), `${r.id} must parse`);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM concept WHERE review_status <> 'preview'").get() as any).n, 0, "nothing in the preview pack is marked reviewed");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM concept").get() as any).n, 30);
});
