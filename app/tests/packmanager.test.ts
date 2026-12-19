import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../src/lib/packManager.ts";

const row = (o: Partial<M.PackRow>): M.PackRow => ({ kind: "grammar", packId: "g", version: "1", languages: ["en"], fixture: false, bytes: 2048, coverage: "x", needs: [], ...o });
test("format, status and sorting", () => {
  assert.equal(M.formatBytes(512), "512 B"); assert.equal(M.formatBytes(2048), "2 KB"); assert.equal(M.formatBytes(5 * 1048576), "5.0 MB");
  assert.match(M.statusText({ fixture: true }), /PREVIEW/); assert.match(M.statusText({ fixture: false }), /Production/);
  const s = M.sortRows([row({ kind: "audio", packId: "a" }), row({ kind: "curriculum", packId: "c" }), row({ packId: "g", version: "1" }), row({ packId: "g", version: "2" })]);
  assert.deepEqual(s.map((r) => r.kind + r.version), ["curriculum1", "grammar2", "grammar1", "audio1"]);
});
test("missing needs and dependents; dictionary is not reported here", () => {
  const cur = row({ kind: "curriculum", packId: "c", needs: [{ kind: "dictionary", packId: "d" }, { kind: "grammar", packId: "g" }, { kind: "reading", packId: "r" }] });
  const g = row({ packId: "g" });
  assert.deepEqual(M.missingNeeds(cur, [cur, g]), ["Reading pack r"]);
  assert.deepEqual(M.dependents(g, [cur, g]).map((x) => x.packId), ["c"]);
  assert.deepEqual(M.dependents(cur, [cur, g]), []);
});
test("removal warning always says history is kept and names the packs that lose a reference; another installed version satisfies dependents", () => {
  const cur = row({ kind: "curriculum", packId: "c", needs: [{ kind: "grammar", packId: "g" }] });
  const g1 = row({ packId: "g", version: "1" }), g2 = row({ packId: "g", version: "2" });
  assert.match(M.removalWarning(g1, [cur, g1]), /history are kept.*Curriculum pack c refers to it/);
  assert.doesNotMatch(M.removalWarning(g1, [cur, g1, g2]), /refers/);
  assert.match(M.removalWarning(cur, [cur, g1]), /history are kept/);
  assert.deepEqual(M.olderVersions(g2, [g1, g2, cur]).map((x) => x.version), ["1"]);
});
test("import kind detection accepts the four content kinds and refuses everything else readably", () => {
  for (const k of ["reading", "audio", "grammar", "curriculum"]) assert.equal(M.detectKind(JSON.stringify({ packKind: k })), k);
  assert.throws(() => M.detectKind(JSON.stringify({ packKind: "dictionary" })), /not a reading, audio, grammar or curriculum pack/);
  assert.throws(() => M.detectKind("nope"), /not valid JSON/);
});
