import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { stageLearningPacks } = createRequire(import.meta.url)("../plugins/stagePack.js");

function setup() {
  const t = mkdtempSync(join(tmpdir(), "stage-"));
  const src = join(t, "src"), app = join(t, "app");
  const mk = (id: string, ver: string, over: object = {}, bytes = Buffer.from("0123456789")) => {
    const d = join(src, id, ver);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "learning.sqlite"), bytes);
    writeFileSync(join(d, "manifest.json"), JSON.stringify({ packId: id, packVersion: ver, fixture: false, redistributable: true, artifacts: [{ bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }], ...over }));
    return d;
  };
  return { t, src, app, mk, done: () => rmSync(t, { recursive: true, force: true }) };
}
const staged = (app: string) => join(app, "src/main/assets/learning-packs");

test("no bundled folder (the normal case until approved content exists): nothing staged, old staging cleared", () => {
  const s = setup();
  mkdirSync(join(staged(s.app), "stale"), { recursive: true });
  assert.deepEqual(stageLearningPacks(s.app, join(s.t, "missing")), []);
  assert.equal(existsSync(staged(s.app)), false);
  s.done();
});
test("a real, redistributable, hash-verified pack is staged", () => {
  const s = setup();
  s.mk("starter-en", "1");
  assert.deepEqual(stageLearningPacks(s.app, s.src), ["starter-en/1"]);
  assert.deepEqual(readdirSync(join(staged(s.app), "starter-en")).sort(), ["learning.sqlite", "manifest.json"]);
  s.done();
});
test("fixture, non-redistributable, mismatched folder, wrong size and tampered packs are refused", () => {
  for (const [name, over, re] of [["fixture", { fixture: true }, /fixture/], ["nonredist", { redistributable: false }, /not redistributable/], ["folder", { packVersion: "9" }, /does not match its folder/]] as const) {
    const s = setup();
    s.mk("q", "1", over);
    assert.throws(() => stageLearningPacks(s.app, s.src), re, name);
    s.done();
  }
  const s = setup();
  const d = s.mk("r", "1");
  writeFileSync(join(d, "learning.sqlite"), "tampered!!");  // same length, different bytes
  assert.throws(() => stageLearningPacks(s.app, s.src), /SHA-256/);
  writeFileSync(join(d, "learning.sqlite"), "short");
  assert.throws(() => stageLearningPacks(s.app, s.src), /size/);
  s.done();
});
