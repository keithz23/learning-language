import { Directory, File } from "expo-file-system";
import { installing } from "./packSweep.ts";
import { installPack, manifestComplete, PackInstallError, recover, removePack, type InstallSpec } from "./packInstall.ts";
import { expoFs } from "./expoFs.ts";

const trim = (u: string) => u.replace(/\/+$/, "");
const running = new Map<string, Promise<unknown>>();
/**
 * Bring a pack root back to a consistent state after an interrupted install, replacement or removal (rules and crash tests: packInstall.ts).
 * Starts once per root per process without blocking the caller; `recoverPackRoot` returns the promise for callers that want to wait (app start).
 * Holds no user data: learning history is in user.sqlite and is never touched here. Failures are ignored: the next launch retries.
 */
export function recoverPackRoot(root: Directory): Promise<unknown> {
  const key = trim(root.uri);
  let p = running.get(key);
  if (!p) {
    p = recover(expoFs, key, (d) => manifestComplete(expoFs, d), installing()).catch(() => []).finally(() => setTimeout(() => running.delete(key), 30000));
    running.set(key, p);
  }
  return p;
}
export function sweepInterrupted(root: Directory): void { if (root.exists) void recoverPackRoot(root); }

/** Install through the shared verified strategy: stage, verify, set aside any old copy, copy in place, manifest last. `picked` are the user's chosen files. */
export async function installPackFiles(o: {
  root: Directory; packId: string; packVersion: string; manifestText: string; replace?: boolean;
  files: Array<{ name: string; picked: File; bytes: number; sha256: string }>; verify?: (staged: Directory) => Promise<void>;
}): Promise<{ replaced: boolean }> {
  const spec: InstallSpec = {
    root: trim(o.root.uri), packId: o.packId, packVersion: o.packVersion, manifestText: o.manifestText, replace: o.replace,
    files: o.files.map((f) => ({ name: f.name, source: f.picked.uri, bytes: f.bytes, sha256: f.sha256 })),
    verify: o.verify ? (dir) => o.verify!(new Directory(dir)) : undefined,
  };
  try { return await installPack(expoFs, spec); } catch (e) { if (e instanceof PackInstallError) throw e; throw e; }
}
export const removePackFolder = (root: Directory, packId: string, packVersion: string): boolean => removePack(expoFs, trim(root.uri), packId, packVersion);
export { PackInstallError };
