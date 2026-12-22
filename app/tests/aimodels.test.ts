import test from "node:test";
import assert from "node:assert/strict";
import { checkFit, isGguf, parseModelManifest, SPACE_MARGIN_BYTES } from "../src/lib/ai/models.ts";
import { installPack, manifestComplete, recover, removePack, type CopyOptions, type Fs } from "../src/lib/packInstall.ts";

const M = { packKind: "ai-model", formatVersion: 1, modelId: "tiny", modelVersion: "1", displayName: "Tiny", runtime: { name: "llama.cpp", format: "gguf", minBuild: 1 }, quantization: "Q4_K_M", contextTokens: 4096, minRamBytes: 2e9,
  license: { spdx: "Apache-2.0", url: "https://example.com/l" }, source: { repo: "a/b", revision: "abc", quantizedBy: "x" }, artifacts: [{ path: "tiny.gguf", bytes: 5000, sha256: "a".repeat(64) }] };
const parse = (o: object) => parseModelManifest(JSON.stringify({ ...M, ...o }));
test("model manifest: licence, provenance, runtime and hash are required; unsafe names and unknown fields are refused", () => {
  assert.equal(parse({}).modelId, "tiny");
  for (const bad of [{ license: { spdx: "gemma", url: "https://x.y" } }, { license: undefined }, { source: { repo: "a/b" } }, { modelId: "../x" }, { modelVersion: "a__b" }, { artifacts: [{ path: "../t.gguf", bytes: 5000, sha256: "a".repeat(64) }] }, { artifacts: [{ path: "t.gguf", bytes: 5000, sha256: "zz" }] }, { artifacts: [] }, { runtime: { name: "x", format: "onnx", minBuild: 1 } }, { extra: 1 }, { packKind: "grammar" }, { artifacts: [{ path: "t.gguf", bytes: 9e12, sha256: "a".repeat(64) }] }])
    assert.throws(() => parse(bad), undefined, JSON.stringify(bad));
});
test("fit checks: size, free space with a margin, memory, engine; GGUF header", () => {
  const m = parse({}), ok = { freeBytes: 5000 + SPACE_MARGIN_BYTES, fileBytes: 5000, runtime: "llama.cpp", ramBytes: 4e9 };
  assert.deepEqual(checkFit(m, ok), { problems: [], warnings: [] });
  assert.equal(checkFit(m, { ...ok, freeBytes: ok.freeBytes - 1 }).problems.length, 1);
  assert.equal(checkFit(m, { ...ok, fileBytes: 4999 }).problems.length, 1);
  assert.equal(checkFit(m, { ...ok, ramBytes: 1e9 }).problems.length, 1);
  assert.equal(checkFit(m, { ...ok, runtime: "other" }).problems.length, 1);
  assert.deepEqual([checkFit(m, { ...ok, runtime: null }).problems.length, checkFit(m, { ...ok, runtime: null }).warnings.length], [0, 1]);
  assert.equal(isGguf(new Uint8Array([0x47, 0x47, 0x55, 0x46, 3, 0, 0, 0])), true); assert.equal(isGguf(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0])), false);
});

class Mem implements Fs {
  files = new Map<string, string>(); dirs = new Set<string>(); ops = 0; crashAt = -1; copies = 0;
  tick() { if (++this.ops === this.crashAt) throw new Error("CRASH"); }
  exists(p: string) { return this.files.has(p) || this.dirs.has(p); } isDir(p: string) { return this.dirs.has(p); }
  list(p: string) { return [...new Set([...this.files.keys(), ...this.dirs].filter((k) => k.startsWith(p + "/")).map((k) => k.slice(p.length + 1).split("/")[0]))]; }
  mkdir(p: string) { this.tick(); const a = p.split("/").filter(Boolean); a.forEach((_, i) => this.dirs.add("/" + a.slice(0, i + 1).join("/"))); }
  remove(p: string) { this.tick(); for (const k of [...this.files.keys()]) if (k === p || k.startsWith(p + "/")) this.files.delete(k); for (const k of [...this.dirs]) if (k === p || k.startsWith(p + "/")) this.dirs.delete(k); }
  async copyFile(a: string, b: string, o?: CopyOptions) { const v = this.files.get(a)!; this.copies++; for (let i = 1; i <= v.length; i++) { this.tick(); if (o?.signal?.aborted) throw new Error("stopped"); this.files.set(b, v.slice(0, i)); o?.onBytes?.(i); } }
  writeText(p: string, t: string) { this.tick(); this.files.set(p, t); } readText(p: string) { return this.files.get(p) ?? ""; }
  size(p: string) { return this.files.get(p)?.length ?? 0; } async sha256(p: string) { return this.files.get(p) ?? ""; }
}
const R = "/d/ai", manifest = JSON.stringify({ artifacts: [{ path: "t.gguf", bytes: 6 }] });
const setup = () => { const fs = new Mem(); fs.files.set("/dl/t.gguf", "MODEL!"); fs.files.set("/d/user.sqlite", "history"); return fs; };
const spec = (o = {}) => ({ root: R, packId: "tiny", packVersion: "1", manifestText: manifest, direct: true, files: [{ name: "t.gguf", source: "/dl/t.gguf", bytes: 6, sha256: "MODEL!" }], ...o });
const complete = (fs: Mem) => manifestComplete(fs, `${R}/tiny/1`);
test("direct install writes one copy only, reports progress, and refuses a second copy or a replace", async () => {
  const fs = setup(), seen: string[] = [];
  await installPack(fs, spec({ onProgress: (s: string, n: number) => seen.push(`${s}${n}`) }));
  assert.equal(complete(fs), true); assert.equal(fs.copies, 1); assert.deepEqual([seen[0], seen.at(-1)], ["copy1", "verify0"]);
  await assert.rejects(installPack(fs, spec()), /already installed/);
  await assert.rejects(installPack(fs, spec({ replace: true })), /Remove the installed copy/);
  assert.equal(removePack(fs, R, "tiny", "1"), true); assert.equal(fs.exists(`${R}/tiny`), false);
});
test("cancelling or a wrong hash leaves nothing behind", async () => {
  const fs = setup(), ctl = new AbortController();
  await assert.rejects(installPack(fs, spec({ signal: ctl.signal, onProgress: (_: string, n: number) => { if (n === 3) ctl.abort(); } })));
  assert.equal(fs.exists(`${R}/tiny`), false);
  await assert.rejects(installPack(fs, spec({ files: [{ name: "t.gguf", source: "/dl/t.gguf", bytes: 6, sha256: "OTHER!" }] })), /Hash check/);
  assert.equal(fs.exists(`${R}/tiny`), false);
});
test("a crash at any step never yields a usable half-model, and recovery cleans up without touching anything else", async () => {
  for (let at = 1; at < 40; at++) {
    const fs = setup(); fs.crashAt = at;
    let ok = true; try { await installPack(fs, spec()); } catch { ok = false; }
    fs.crashAt = -1;
    if (!ok) { await recover(fs, R, (d) => manifestComplete(fs, d)); assert.equal(complete(fs), false, `step ${at}`); assert.equal(fs.exists(`${R}/tiny/1`), false, `step ${at}`); await installPack(fs, spec()); }
    assert.equal(complete(fs), true); assert.equal(fs.files.get("/d/user.sqlite"), "history");
    if (ok) return;
  }
  assert.fail("never completed");
});
