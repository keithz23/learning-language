// One verified install strategy for every pack kind (reading, audio, grammar, curriculum). Pure: it talks to an abstract `Fs`, so tests can crash it at any step.
// Rules:
//  * COPY, never move (a File.move lost a database file on a device; the cause was not determined, so no pack code relies on move).
//  * The manifest is the commit marker: it is written LAST, after the files are verified in place. A folder without a manifest never held a usable pack.
//  * Staging happens in `.tmp-*`; the staged files are verified (size, hash, caller checks) before the installed pack is touched at all.
//  * Replacing an installed version keeps the old copy as `.old-<id>__<version>` until the new one is complete; an interrupted replacement is rolled
//    back (or finished) by `recover`, so there is always one valid copy and user learning history (which is in user.sqlite) is never involved.
//  * Removal deletes the manifest first, so an interrupted removal leaves a folder that recovery finishes deleting.
export type CopyOptions = { signal?: AbortSignal; onBytes?: (done: number) => void };
export type Fs = {
  exists(p: string): boolean; isDir(p: string): boolean; list(p: string): string[]; mkdir(p: string): void; remove(p: string): void;
  copyFile(from: string, to: string, o?: CopyOptions): Promise<void>; writeText(p: string, text: string): void; readText(p: string): string; size(p: string): number; sha256(p: string, signal?: AbortSignal): Promise<string>;
};
export class PackInstallError extends Error {}
export type PackFile = { name: string; source: string; bytes: number; sha256: string };
export type InstallSpec = {
  root: string; packId: string; packVersion: string; manifestText: string; files: PackFile[];
  /** Extra checks on the staged directory (integrity_check, meta, review rules). Throw to refuse. */
  verify?: (stagedDir: string) => Promise<void>;
  /** Replace an already installed copy of the same version (keeps the old one until the new one is complete). */
  replace?: boolean;
  /** Stop at the next safe point; everything half-written is removed. */
  signal?: AbortSignal;
  onProgress?: (step: "copy" | "verify", bytes: number) => void;
  /** For multi-gigabyte files: write once, straight into the version folder, instead of staging a second copy. Still safe: the manifest is written last, so an
   *  interrupted install is an incomplete folder that `recover` deletes. Not combinable with `replace` (remove the old copy first). */
  direct?: boolean;
};
export const MANIFEST = "manifest.json";
const j = (...p: string[]) => p.join("/");
const asideName = (id: string, v: string) => `.old-${id}__${v}`;

/** A pack folder is complete when its manifest is present and every listed file has the declared size. */
export type Check = (fs: Fs, dir: string) => boolean;
export const completeWith = (files: Array<{ name: string; bytes: number }>): Check => (fs, dir) => fs.exists(j(dir, MANIFEST)) && files.every((f) => fs.exists(j(dir, f.name)) && fs.size(j(dir, f.name)) === f.bytes);

const stopIf = (signal?: AbortSignal) => { if (signal?.aborted) throw new PackInstallError("Import cancelled."); };
async function copyVerified(fs: Fs, f: PackFile, dest: string, s?: Pick<InstallSpec, "signal" | "onProgress">) {
  stopIf(s?.signal);
  await fs.copyFile(f.source, dest, { signal: s?.signal, onBytes: (n) => s?.onProgress?.("copy", n) });
  stopIf(s?.signal);
  if (!fs.exists(dest) || fs.size(dest) !== f.bytes) throw new PackInstallError(`${f.name} could not be stored completely on this device.`);
  s?.onProgress?.("verify", 0);
  if ((await fs.sha256(dest, s?.signal)) !== f.sha256) throw new PackInstallError(`Hash check failed for ${f.name}: the file is damaged or was changed.`);
}

export async function installPack(fs: Fs, s: InstallSpec): Promise<{ replaced: boolean }> {
  const idDir = j(s.root, s.packId), finalDir = j(idDir, s.packVersion), tmp = j(s.root, `.tmp-${s.packId}__${s.packVersion}`), aside = j(s.root, asideName(s.packId, s.packVersion));
  const complete = completeWith(s.files);
  const present = fs.exists(finalDir) && complete(fs, finalDir);
  if (present && !s.replace) throw new PackInstallError("This pack version is already installed.");
  if (s.direct && s.replace) throw new PackInstallError("Remove the installed copy first.");
  fs.mkdir(s.root);
  if (s.direct) return installDirect(fs, s, idDir, finalDir);
  if (fs.exists(tmp)) fs.remove(tmp);
  let movedAside = false;
  try {
    // 1. stage and verify; nothing installed is touched yet
    fs.mkdir(tmp);
    for (const f of s.files) await copyVerified(fs, f, j(tmp, f.name), s);
    fs.writeText(j(tmp, MANIFEST), s.manifestText); // staged only: verify() may open the pack as installed; the real commit marker is written last, in place
    if (s.verify) await s.verify(tmp);
    // 2. clear an unusable leftover, or set the old copy aside
    if (fs.exists(finalDir) && !present) fs.remove(finalDir);
    if (present) {
      if (fs.exists(aside)) fs.remove(aside);
      fs.mkdir(aside);
      for (const name of fs.list(finalDir)) await fs.copyFile(j(finalDir, name), j(aside, name));
      movedAside = true;
      fs.remove(j(finalDir, MANIFEST)); // from here on the folder is "not a pack" until the new manifest is written
      fs.remove(finalDir);
    }
    // 3. place the files, verify in place, then commit by writing the manifest
    fs.mkdir(idDir); fs.mkdir(finalDir);
    for (const f of s.files) await copyVerified(fs, { ...f, source: j(tmp, f.name) }, j(finalDir, f.name));
    fs.writeText(j(finalDir, MANIFEST), s.manifestText);
    if (!complete(fs, finalDir)) throw new PackInstallError("The pack could not be stored on this device.");
  } catch (e) {
    // roll back: remove the half-written folder and restore the set-aside copy
    try {
      if (fs.exists(finalDir) && !complete(fs, finalDir)) fs.remove(finalDir);
      else if (movedAside && fs.exists(finalDir)) fs.remove(finalDir);
      if (movedAside && fs.exists(aside)) { fs.mkdir(idDir); fs.mkdir(finalDir); for (const name of fs.list(aside)) await fs.copyFile(j(aside, name), j(finalDir, name)); }
      if (movedAside && fs.exists(aside) && fs.exists(finalDir) && fs.exists(j(finalDir, MANIFEST))) fs.remove(aside);
    } catch { /* recover() finishes this on next launch */ }
    throw e;
  } finally { try { if (fs.exists(tmp)) fs.remove(tmp); } catch { /* swept later */ } }
  if (fs.exists(aside)) fs.remove(aside);
  return { replaced: present };
}

async function installDirect(fs: Fs, s: InstallSpec, idDir: string, finalDir: string): Promise<{ replaced: boolean }> {
  if (fs.exists(finalDir)) fs.remove(finalDir); // the caller already refused a complete copy, so this is an interrupted one
  try {
    fs.mkdir(idDir); fs.mkdir(finalDir);
    for (const f of s.files) await copyVerified(fs, f, j(finalDir, f.name), s);
    if (s.verify) await s.verify(finalDir);
    stopIf(s.signal);
    fs.writeText(j(finalDir, MANIFEST), s.manifestText);
    if (!completeWith(s.files)(fs, finalDir)) throw new PackInstallError("The files could not be stored on this device.");
    return { replaced: false };
  } catch (e) {
    try { if (fs.exists(finalDir)) fs.remove(finalDir); if (fs.exists(idDir) && fs.list(idDir).length === 0) fs.remove(idDir); } catch { /* recover() finishes this on next launch */ }
    throw e;
  }
}

/** Remove one installed version. The manifest goes first so an interruption leaves a folder recovery deletes. Returns false when it was not installed. */
export function removePack(fs: Fs, root: string, packId: string, packVersion: string): boolean {
  const dir = j(root, packId, packVersion);
  if (!fs.exists(dir)) return false;
  if (fs.exists(j(dir, MANIFEST))) fs.remove(j(dir, MANIFEST));
  fs.remove(dir);
  const idDir = j(root, packId);
  if (fs.exists(idDir) && fs.list(idDir).length === 0) fs.remove(idDir);
  return true;
}

/**
 * Bring a pack root back to a consistent state after a crash. `check(dir, packId)` says whether a version folder is a complete pack (it parses the manifest).
 * Actions: delete `.tmp-*`; for a `.old-<id>__<v>` set-aside copy, delete it when the installed version is complete, else restore it; delete version folders
 * without a complete pack. Never touches a complete installed pack. Returns the actions taken (for tests and logs).
 */
export async function recover(fs: Fs, root: string, check: (dir: string) => boolean, busy = false): Promise<string[]> {
  const did: string[] = [];
  if (busy || !fs.exists(root)) return did;
  for (const name of fs.list(root)) {
    const p = j(root, name);
    if (!fs.isDir(p)) continue;
    if (name.startsWith(".tmp-")) { fs.remove(p); did.push(`remove ${name}`); continue; }
    if (name.startsWith(".old-")) {
      const m = /^\.old-(.+?)__(.+)$/.exec(name);
      if (!m) continue;
      const final = j(root, m[1], m[2]);
      if (fs.exists(final) && check(final)) { fs.remove(p); did.push(`drop ${name}`); continue; }
      if (fs.exists(final)) fs.remove(final);
      fs.mkdir(j(root, m[1])); fs.mkdir(final);
      for (const f of fs.list(p)) await fs.copyFile(j(p, f), j(final, f));
      if (check(final)) { fs.remove(p); did.push(`restore ${name}`); } else { fs.remove(final); did.push(`unrestorable ${name}`); }
    }
  }
  for (const id of fs.list(root)) {
    const idDir = j(root, id);
    if (id.startsWith(".") || !fs.isDir(idDir)) continue;
    for (const v of fs.list(idDir)) {
      const vd = j(idDir, v);
      if (v.startsWith(".") || !fs.isDir(vd)) continue;
      if (!check(vd)) { fs.remove(vd); did.push(`remove incomplete ${id}/${v}`); }
    }
    if (fs.exists(idDir) && fs.list(idDir).length === 0) fs.remove(idDir);
  }
  return did;
}

/** Format-agnostic completeness check for recovery: every pack kind's manifest lists `artifacts: [{path, bytes}]` (reading/audio/grammar/curriculum). */
export function manifestComplete(fs: Fs, dir: string): boolean {
  try {
    if (!fs.exists(j(dir, MANIFEST))) return false;
    const m = JSON.parse(fs.readText(j(dir, MANIFEST)));
    const a = Array.isArray(m?.artifacts) ? m.artifacts : m?.artifact ? [m.artifact] : [];
    return a.length > 0 && a.every((x: any) => typeof x?.path === "string" && fs.exists(j(dir, x.path)) && fs.size(j(dir, x.path)) === x.bytes);
  } catch { return false; }
}
