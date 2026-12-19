import test from "node:test";
import assert from "node:assert/strict";
import { guardInstall, installing, planSweep, type Entry } from "../src/lib/packSweep.ts";

const pack = (name: string, versions: Array<[string, boolean]>): Entry => ({ name, dir: true, children: versions.map(([v, m]) => ({ name: v, dir: true, hasManifest: m })) });

test("sweep removes staging folders and manifest-less version folders only", () => {
  const root: Entry[] = [
    { name: ".tmp-123", dir: true },
    pack("reading-original", [["20261219", true], ["20261220", false]]),
    pack("other", [["1", true]]),
    { name: ".hidden", dir: true, children: [{ name: "x", dir: true, hasManifest: false }] },
    { name: "stray.txt", dir: false },
  ];
  assert.deepEqual(planSweep(root, false), [".tmp-123", "reading-original/20261220"]);
});

test("sweep never touches a pack that has a manifest, whatever else is in the folder", () => {
  const root: Entry[] = [pack("a", [["1", true], ["2", true]]), pack("b", [["1", true]])];
  assert.deepEqual(planSweep(root, false), []);
  assert.deepEqual(planSweep([], false), []);
});

test("sweep ignores dot-folders inside a pack folder and plain files", () => {
  const root: Entry[] = [{ name: "a", dir: true, children: [{ name: ".tmp-9", dir: true, hasManifest: false }, { name: "f", dir: false }, { name: "1", dir: true, hasManifest: true }] }];
  assert.deepEqual(planSweep(root, false), []);
});

test("nothing is swept while an install is running in this process", async () => {
  const root: Entry[] = [{ name: ".tmp-1", dir: true }, pack("a", [["1", false]])];
  assert.equal(installing(), false);
  let during: string[] = [];
  await guardInstall(async () => { assert.equal(installing(), true); during = planSweep(root); });
  assert.deepEqual(during, [], "an in-progress install's half-written folder is not removed");
  assert.equal(installing(), false);
  assert.deepEqual(planSweep(root), [".tmp-1", "a/1"]);
});

test("the install guard is released even when the install fails", async () => {
  await assert.rejects(guardInstall(async () => { throw new Error("disk full"); }), /disk full/);
  assert.equal(installing(), false);
  await Promise.all([guardInstall(async () => { assert.equal(installing(), true); }), guardInstall(async () => { assert.equal(installing(), true); })]);
  assert.equal(installing(), false);
});
