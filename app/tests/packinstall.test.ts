import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "../src/lib/packInstall.ts";

// In-memory filesystem. Files hold a string (its length is the size, its text is the "hash"). `crashAt` throws at the N-th mutating operation, leaving state as it is.
class FakeFs implements P.Fs {
  files = new Map<string, string>(); dirs = new Set<string>(["/"]); ops = 0; crashAt = -1; failCopyOf = "";
  private tick() { if (++this.ops === this.crashAt) throw new Error("CRASH"); }
  exists(p: string) { return this.files.has(p) || this.dirs.has(p); }
  isDir(p: string) { return this.dirs.has(p); }
  list(p: string) { const pre = p + "/"; const out = new Set<string>(); for (const k of [...this.files.keys(), ...this.dirs]) if (k.startsWith(pre) && k.length > pre.length) out.add(k.slice(pre.length).split("/")[0]); return [...out]; }
  mkdir(p: string) { this.tick(); const parts = p.split("/").filter(Boolean); let cur = ""; for (const x of parts) { cur += "/" + x; this.dirs.add(cur); } }
  remove(p: string) { this.tick(); this.files.delete(p); this.dirs.delete(p); for (const k of [...this.files.keys()]) if (k.startsWith(p + "/")) this.files.delete(k); for (const d of [...this.dirs]) if (d.startsWith(p + "/")) this.dirs.delete(d); }
  async copyFile(a: string, b: string) { this.tick(); if (this.failCopyOf && a.includes(this.failCopyOf)) { this.files.set(b, (this.files.get(a) ?? "").slice(0, 2)); return; } const v = this.files.get(a); if (v === undefined) throw new Error("no source " + a); this.files.set(b, v); }
  writeText(p: string, t: string) { this.tick(); this.files.set(p, t); }
  readText(p: string) { return this.files.get(p) ?? ""; }
  size(p: string) { return (this.files.get(p) ?? "").length; }
  async sha256(p: string) { return this.files.get(p) ?? ""; }
}
const ROOT = "/docs/packs";
const content = (v: string) => `DB-${v}-contents`;
const spec = (v: string, o: Partial<P.InstallSpec> = {}): P.InstallSpec => ({ root: ROOT, packId: "cur", packVersion: v, manifestText: `{"v":"${v}"}`, files: [{ name: "c.sqlite", source: `/dl/${v}.sqlite`, bytes: content(v).length, sha256: content(v) }], ...o });
const check = (fs: P.Fs, dir: string) => fs.exists(`${dir}/manifest.json`) && fs.exists(`${dir}/c.sqlite`) && fs.size(`${dir}/c.sqlite`) === fs.size(`${dir}/c.sqlite`) && fs.size(`${dir}/c.sqlite`) > 0 && ((fs as FakeFs).files.get(`${dir}/c.sqlite`) ?? "").startsWith("DB-") && ((fs as FakeFs).files.get(`${dir}/c.sqlite`) ?? "").endsWith("-contents");
const fresh = () => { const fs = new FakeFs(); for (const v of ["1", "2"]) fs.files.set(`/dl/${v}.sqlite`, content(v)); fs.dirs.add("/dl"); return fs; };
const installedVersions = (fs: FakeFs) => (fs.exists(`${ROOT}/cur`) ? fs.list(`${ROOT}/cur`) : []).filter((v) => check(fs, `${ROOT}/cur/${v}`));

test("fresh install stores files, manifest last, and leaves no staging folder", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  assert.deepEqual(installedVersions(fs), ["1"]);
  assert.equal(fs.exists(`${ROOT}/.tmp-cur__1`), false);
  await assert.rejects(P.installPack(fs, spec("1")), /already installed/);
});
test("a damaged file (hash/size) is refused before anything installed is touched", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  fs.failCopyOf = "/dl/2";
  await assert.rejects(P.installPack(fs, spec("2")), P.PackInstallError);
  assert.deepEqual(installedVersions(fs), ["1"]);
  assert.equal(fs.exists(`${ROOT}/cur/2`), false);
  assert.equal(fs.exists(`${ROOT}/.tmp-cur__2`), false);
});
test("a failing verify step refuses the install and keeps the existing pack", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  await assert.rejects(P.installPack(fs, spec("1", { replace: true, verify: async () => { throw new P.PackInstallError("bad meta"); } })), /bad meta/);
  assert.deepEqual(installedVersions(fs), ["1"]);
});
test("replacement of the same version swaps content and removes the set-aside copy", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  fs.files.set("/dl/1.sqlite", "DB-1-contents"); // same size so the second install is a 'replace'
  const r = await P.installPack(fs, spec("1", { replace: true, manifestText: '{"v":"1b"}' }));
  assert.equal(r.replaced, true);
  assert.equal(fs.files.get(`${ROOT}/cur/1/manifest.json`), '{"v":"1b"}');
  assert.deepEqual(fs.list(ROOT).filter((n) => n.startsWith(".")), []);
});
test("crash at EVERY step of a fresh install: recovery leaves nothing or a complete pack, never a broken one", async () => {
  let crashed = 0;
  for (let k = 1; k < 60; k++) {
    const fs = fresh(); fs.crashAt = k;
    let threw = false;
    try { await P.installPack(fs, spec("1")); } catch { threw = true; }
    fs.crashAt = -1;
    await P.recover(fs, ROOT, (d) => check(fs, d));
    const v = installedVersions(fs);
    assert.ok(v.length === 0 || (v.length === 1 && v[0] === "1"), `k=${k}: ${v}`);
    if (!threw) { assert.deepEqual(v, ["1"]); break; }
    crashed++;
    for (const n of fs.list(ROOT)) assert.ok(!n.startsWith("."), `k=${k}: leftover ${n}`);
    for (const id of fs.exists(`${ROOT}/cur`) ? fs.list(`${ROOT}/cur`) : []) assert.ok(check(fs, `${ROOT}/cur/${id}`), `k=${k}: broken folder ${id}`);
  }
  assert.ok(crashed > 5);
});
test("crash at EVERY step of a replacement: after recovery exactly one valid copy exists (old or new), never neither", async () => {
  let crashed = 0, sawOld = false, sawNew = false;
  for (let k = 1; k < 80; k++) {
    const fs = fresh();
    await P.installPack(fs, spec("1"));
    fs.files.set("/dl/1.sqlite", "DB-1-contents");
    fs.crashAt = fs.ops + k;
    let threw = false;
    try { await P.installPack(fs, spec("1", { replace: true, manifestText: '{"v":"NEW"}' })); } catch { threw = true; }
    fs.crashAt = -1;
    await P.recover(fs, ROOT, (d) => check(fs, d));
    assert.deepEqual(installedVersions(fs), ["1"], `k=${k}`);
    const m = fs.files.get(`${ROOT}/cur/1/manifest.json`);
    assert.ok(m === '{"v":"1"}' || m === '{"v":"NEW"}', `k=${k}: ${m}`);
    if (m === '{"v":"1"}') sawOld = true; else sawNew = true;
    assert.deepEqual(fs.list(ROOT).filter((n) => n.startsWith(".")), [], `k=${k}`);
    if (!threw) break;
    crashed++;
  }
  assert.ok(crashed > 8 && sawOld && sawNew);
});
test("installing a new version keeps the other versions untouched", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  for (let k = 1; k < 40; k++) {
    const f2 = fresh(); await P.installPack(f2, spec("1")); f2.crashAt = f2.ops + k;
    try { await P.installPack(f2, spec("2")); } catch { /* crash */ }
    f2.crashAt = -1; await P.recover(f2, ROOT, (d) => check(f2, d));
    assert.ok(installedVersions(f2).includes("1"), `k=${k}`);
  }
  await P.installPack(fs, spec("2"));
  assert.deepEqual(installedVersions(fs).sort(), ["1", "2"]);
});
test("removal deletes the version and empties the id folder; an interrupted removal is finished by recovery", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  assert.equal(P.removePack(fs, ROOT, "cur", "1"), true);
  assert.equal(fs.exists(`${ROOT}/cur`), false);
  assert.equal(P.removePack(fs, ROOT, "cur", "1"), false);
  for (let k = 1; k < 6; k++) {
    const f2 = fresh(); await P.installPack(f2, spec("1")); f2.crashAt = f2.ops + k;
    try { P.removePack(f2, ROOT, "cur", "1"); } catch { /* crash */ }
    f2.crashAt = -1; await P.recover(f2, ROOT, (d) => check(f2, d));
    const left = installedVersions(f2); // the crash hit before the first delete (pack intact) or after it (pack gone): never half a pack
    assert.ok(left.length === 0 || left[0] === "1", `k=${k}`);
    if (k > 1) { assert.deepEqual(left, [], `k=${k}`); assert.equal(f2.exists(`${ROOT}/cur/1`), false, `k=${k}`); }
  }
});
test("recovery never deletes a complete pack and does nothing while an install is running", async () => {
  const fs = fresh();
  await P.installPack(fs, spec("1"));
  fs.mkdir(`${ROOT}/.tmp-other__1`);
  assert.deepEqual(await P.recover(fs, ROOT, (d) => check(fs, d), true), []);
  assert.ok(fs.exists(`${ROOT}/.tmp-other__1`));
  await P.recover(fs, ROOT, (d) => check(fs, d));
  assert.deepEqual(installedVersions(fs), ["1"]);
  assert.equal(fs.exists(`${ROOT}/.tmp-other__1`), false);
});
test("manifestComplete reads artifacts from the manifest and rejects missing/short files", async () => {
  const fs = fresh();
  const man = JSON.stringify({ artifacts: [{ path: "c.sqlite", bytes: content("1").length }] });
  await P.installPack(fs, spec("1", { manifestText: man }));
  assert.equal(P.manifestComplete(fs, `${ROOT}/cur/1`), true);
  fs.files.set(`${ROOT}/cur/1/c.sqlite`, "x");
  assert.equal(P.manifestComplete(fs, `${ROOT}/cur/1`), false);
  assert.equal(P.manifestComplete(fs, `${ROOT}/cur/9`), false);
  fs.files.set(`${ROOT}/cur/1/manifest.json`, "not json");
  assert.equal(P.manifestComplete(fs, `${ROOT}/cur/1`), false);
});
