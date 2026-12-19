// Installed reading packs on the device: install (verified, atomic) and open (read-only). Platform glue; the
// parsing/validation rules live in readingPack.ts (tested in Node). A broken or incompatible pack is skipped, never fatal.
import { Directory, File, Paths } from "expo-file-system";
import { guardInstall } from "./packSweep.ts";
import { sweepInterrupted } from "./packFs.ts";
export { sweepInterrupted };
import * as SQLite from "expo-sqlite";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { bundledLearningPlan, bundledPackProblem, dictionaryCompatible } from "./learningPack"; // the dictionary-compatibility and bundling rules are shared with learning packs
import { checkReadingDb, ReadingManifest, ReadingPackError, parseReadingManifest } from "./readingPack";

const CHUNK = 1 << 20;
export const readingDir = () => new Directory(Paths.document, "reading-packs");
const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
export type OpenReadingPack = { manifest: ReadingManifest; db: SQLite.SQLiteDatabase };
export type ReadingPackIssue = { where: string; message: string };

async function openChecked(dir: Directory, manifest: ReadingManifest): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("reading.sqlite", { useNewConnection: true }, toPath(dir.uri));
  try {
    await db.execAsync("PRAGMA query_only = ON");
    await checkReadingDb(db, manifest);
    return db;
  } catch (e) {
    await db.closeAsync();
    throw e;
  }
}


/** Open every installed reading pack that matches the active dictionary. Problems are returned, not thrown. */
export async function loadReadingPacks(active: { packId: string; packVersion: string }): Promise<{ packs: OpenReadingPack[]; issues: ReadingPackIssue[] }> {
  const packs: OpenReadingPack[] = [], issues: ReadingPackIssue[] = [];
  const root = readingDir();
  if (!root.exists) return { packs, issues };
  sweepInterrupted(root);
  for (const idDir of root.list()) {
    if (!(idDir instanceof Directory) || idDir.name.startsWith(".")) continue;
    for (const verDir of idDir.list()) {
      if (!(verDir instanceof Directory) || verDir.name.startsWith(".")) continue;
      const where = `${idDir.name}/${verDir.name}`;
      try {
        const m = parseReadingManifest(new File(verDir, "manifest.json").textSync());
        if (m.packId !== idDir.name || m.packVersion !== verDir.name) throw new ReadingPackError("manifest does not match its folder");
        const f = new File(verDir, "reading.sqlite");
        if (!f.exists || f.size !== m.artifact.bytes) throw new ReadingPackError("database missing or size differs from the manifest");
        if (!dictionaryCompatible(m, active)) throw new ReadingPackError("needs a different dictionary version");
        packs.push({ manifest: m, db: await openChecked(verDir, m) });
      } catch (e: any) {
        issues.push({ where, message: String(e?.message ?? e) });
      }
    }
  }
  return { packs, issues };
}

export async function sha256File(file: File): Promise<string> {
  const h = file.open();
  try {
    const hash = sha256.create();
    for (;;) {
      const chunk = h.readBytes(CHUNK);
      if (chunk.length === 0) break;
      hash.update(chunk);
    }
    return bytesToHex(hash.digest());
  } finally {
    h.close();
  }
}

/** Install from the picked manifest.json + reading.sqlite. Verified in a temp folder first; an existing pack is never overwritten. */
async function installReadingPackInner(picked: File[], active: { packId: string; packVersion: string }): Promise<ReadingManifest> {
  const mf = picked.find((f) => f.name === "manifest.json"), dbf = picked.find((f) => f.name === "reading.sqlite");
  if (!mf || !dbf) throw new ReadingPackError("Select both manifest.json and reading.sqlite.");
  const mtext = await mf.text();
  const m = parseReadingManifest(mtext);
  if (!dictionaryCompatible(m, active)) throw new ReadingPackError("This pack was built for a different dictionary version.");
  if ((dbf.size ?? -1) !== m.artifact.bytes) throw new ReadingPackError("reading.sqlite size does not match the manifest.");
  const root = readingDir();
  root.create({ intermediates: true, idempotent: true });
  const finalDir = new Directory(root, m.packId, m.packVersion);
  if (finalDir.exists && !new File(finalDir, "manifest.json").exists) finalDir.delete(); // leftover of an install that was cut short
  if (finalDir.exists) throw new ReadingPackError("This reading pack version is already installed.");
  const tmp = new Directory(root, `.tmp-${Date.now()}`);
  try {
    tmp.create({ intermediates: true, idempotent: true });
    const tdb = new File(tmp, "reading.sqlite");
    await dbf.copy(tdb);
    if (tdb.size !== m.artifact.bytes || (await sha256File(tdb)) !== m.artifact.sha256) throw new ReadingPackError("Hash check failed: the file is damaged or was changed.");
    new File(tmp, "manifest.json").write(mtext);
    const probe = await openChecked(tmp, m);
    await probe.closeAsync();
    new Directory(root, m.packId).create({ intermediates: true, idempotent: true });
    finalDir.create({ intermediates: true, idempotent: true });
    tdb.move(new File(finalDir, "reading.sqlite"));
    // Written in place (as the dictionary installer does), not moved: a moved manifest went missing on a real device.
    new File(finalDir, "manifest.json").write(mtext);
    return m;
  } catch (e) {
    if (finalDir.exists && !new File(finalDir, "manifest.json").exists) finalDir.delete();
    throw e;
  } finally {
    if (tmp.exists) tmp.delete();
  }
}

export function removeReadingPack(packId: string, packVersion: string): void {
  const d = new Directory(readingDir(), packId, packVersion);
  if (d.exists) d.delete();
}

/**
 * Reading packs bundled in the APK (assets/reading-packs/<id>/{manifest.json,reading.sqlite}): installed on first launch or app
 * update with no user action. Absent folder = nothing bundled (the normal case until reviewed content exists). Manual import still works.
 * Problems are returned, never thrown. Pack versions the user imported are never replaced by a different pack id.
 */
async function installBundledReadingPacksInner(active: { packId: string; packVersion: string }): Promise<ReadingPackIssue[]> {
  const issues: ReadingPackIssue[] = [];
  const root = new Directory(Paths.bundle, "reading-packs");
  if (!root.exists) return issues;
  for (const d of root.list()) {
    if (!(d instanceof Directory)) continue;
    try {
      const mf = new File(d, "manifest.json"), dbf = new File(d, "reading.sqlite");
      const m = parseReadingManifest(await mf.text());
      const bad = bundledPackProblem(m);
      if (bad) throw new ReadingPackError(bad);
      if (!dictionaryCompatible(m, active)) continue; // built for another dictionary version: leave it for later
      const idDir = new Directory(readingDir(), m.packId);
      const installed = idDir.exists ? idDir.list().filter((x) => x instanceof Directory && !x.name.startsWith(".")).map((x) => x.name) : [];
      const plan = bundledLearningPlan(installed, m.packVersion);
      if (!plan.install) continue;
      await installReadingPack([mf, dbf], active);
      for (const v of plan.removeOlder) removeReadingPack(m.packId, v);
    } catch (e: any) {
      issues.push({ where: `bundled/${d.name}`, message: String(e?.message ?? e) });
    }
  }
  return issues;
}

/** Runs with the install guard on, so a concurrent sweep cannot delete this install's half-written folder. */
export const installReadingPack = (picked: File[], active: { packId: string; packVersion: string }): Promise<ReadingManifest> => guardInstall(() => installReadingPackInner(picked, active));

/** Runs with the install guard on, so a concurrent sweep cannot delete this install's half-written folder. */
export const installBundledReadingPacks = (active: { packId: string; packVersion: string }): Promise<ReadingPackIssue[]> => guardInstall(() => installBundledReadingPacksInner(active));
