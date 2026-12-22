import assert from "node:assert/strict";
import test from "node:test";
import { bundleText, planBundle, type BundleFolder } from "../src/lib/packBundle.ts";

const man = (kind: string, id = "p", o: object = {}) => JSON.stringify({ packKind: kind, packId: id, packVersion: "1", fixture: true, ...o });
const folder = (group: number, kind: string, text: string | null = man(kind)): BundleFolder => ({ group, files: ["manifest.json", `${kind}.sqlite`], manifestText: text });

test("bundle: packs that others need come first; preview is reported", () => {
  const p = planBundle([folder(0, "audio"), folder(1, "curriculum"), folder(2, "grammar"), folder(3, "reading")], () => null);
  assert.deepEqual(p.steps.map((s) => [s.kind, s.group]), [["reading", 3], ["grammar", 2], ["curriculum", 1], ["audio", 0]]);
  assert.equal(p.preview, true); assert.ok(p.steps.every((s) => !s.replace));
  assert.equal(planBundle([folder(0, "grammar", man("grammar", "p", { fixture: false }))], () => null).preview, false);
});
test("bundle: the same content is skipped, changed content of the same version replaces", () => {
  const p = planBundle([folder(0, "grammar"), folder(1, "reading")], (k) => (k === "grammar" ? man("grammar") : man("reading", "p", { changed: 1 })));
  assert.deepEqual(p.same, ["Grammar p 1"]); assert.deepEqual(p.steps.map((s) => [s.kind, s.replace]), [["reading", true]]);
});
test("bundle: a bad folder is reported and does not block the others", () => {
  const p = planBundle([folder(0, "grammar", null), folder(1, "grammar", "{"), folder(2, "grammar", man("dictionary")), folder(3, "grammar", man("grammar", "../../x")), { group: 4, files: ["manifest.json"], manifestText: man("audio") }, folder(5, "reading"), folder(6, "reading"), folder(7, "grammar", man("grammar", ".."))], () => null);
  assert.deepEqual(p.steps.map((s) => s.group), [5]); assert.equal(p.failed.length, 7);
  assert.match(p.failed[4].why, /audio.sqlite is missing/); assert.match(p.failed[5].why, /twice/);
});
test("bundle: messages", () => {
  assert.equal(bundleText({ installed: [], same: [], failed: [], preview: false }), "This .zip file holds no content packs.");
  const t = bundleText({ installed: ["Grammar a 1"], same: ["Reading b 1"], failed: [{ what: "Folder 3", why: "manifest.json is missing" }], preview: true });
  assert.match(t, /Installed 1 pack: Grammar a 1\. PREVIEW/); assert.match(t, /Already installed: Reading b 1/); assert.match(t, /Not installed: Folder 3\. manifest.json is missing\./);
});
