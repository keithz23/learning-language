// Installed learning packs on the device: install (verified, atomic) and open (read-only). Platform glue; the
// parsing/validation rules live in learningPack.ts (tested in Node). A broken or incompatible pack is skipped, never fatal.
import { Directory, File, Paths } from "expo-file-system";
import { guardInstall } from "./packSweep.ts";
import { sweepInterrupted } from "./packFs.ts";
export { sweepInterrupted };
import * as SQLite from "expo-sqlite";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { bundledLearningPlan, bundledPackProblem, checkLearningDb, dictionaryCompatible, LearningManifest, LearningPackError, parseLearningManifest } from "./learningPack";

const CHUNK = 1 << 20;
export const learningDir = () => new Directory(Paths.document, "learning-packs");
const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
export type OpenLearningPack = { manifest: LearningManifest; db: SQLite.SQLiteDatabase };
export type LearningPackIssue = { where: string; message: string };

async function openChecked(dir: Directory, manifest: LearningManifest): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("learning.sqlite", { useNewConnection: true }, toPath(dir.uri));
  try {
    await db.execAsync("PRAGMA query_only = ON");
    await checkLearningDb(db, manifest);
    return db;
  } catch (e) {
    await db.closeAsync();
    throw e;
  }
}


/** Open every installed learning pack that matches the active dictionary. Problems are returned, not thrown. */
export async function loadLearningPacks(active: { packId: string; packVersion: string }): Promise<{ packs: OpenLearningPack[]; issues: LearningPackIssue[] }> {
  const packs: OpenLearningPack[] = [], issues: LearningPackIssue[] = [];
  const root = learningDir();
  if (!root.exists) return { packs, issues };
  sweepInterrupted(root);
  for (const idDir of root.list()) {
    if (!(idDir instanceof Directory) || idDir.name.startsWith(".")) continue;
    for (const verDir of idDir.list()) {
      if (!(verDir instanceof Directory) || verDir.name.startsWith(".")) continue;
      const where = `${idDir.name}/${verDir.name}`;
      try {
        const m = parseLearningManifest(new File(verDir, "manifest.json").textSync());
        if (m.packId !== idDir.name || m.packVersion !== verDir.name) throw new LearningPackError("manifest does not match its folder");
        const f = new File(verDir, "learning.sqlite");
        if (!f.exists || f.size !== m.artifact.bytes) throw new LearningPackError("database missing or size differs from the manifest");
        if (!dictionaryCompatible(m, active)) throw new LearningPackError("needs a different dictionary version");
        packs.push({ manifest: m, db: await openChecked(verDir, m) });
      } catch (e: any) {
        issues.push({ where, message: String(e?.message ?? e) });
      }
    }
  }
  return { packs, issues };
}

async function sha256File(file: File): Promise<string> {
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

/** Install from the picked manifest.json + learning.sqlite. Verified in a temp folder first; an existing pack is never overwritten. */
async function installLearningPackInner(picked: File[], active: { packId: string; packVersion: string }): Promise<LearningManifest> {
  const mf = picked.find((f) => f.name === "manifest.json"), dbf = picked.find((f) => f.name === "learning.sqlite");
  if (!mf || !dbf) throw new LearningPackError("Select both manifest.json and learning.sqlite.");
  const mtext = await mf.text();
  const m = parseLearningManifest(mtext);
  if (!dictionaryCompatible(m, active)) throw new LearningPackError("This pack was built for a different dictionary version.");
  if ((dbf.size ?? -1) !== m.artifact.bytes) throw new LearningPackError("learning.sqlite size does not match the manifest.");
  const root = learningDir();
  root.create({ intermediates: true, idempotent: true });
  const finalDir = new Directory(root, m.packId, m.packVersion);
  if (finalDir.exists && !new File(finalDir, "manifest.json").exists) finalDir.delete(); // leftover of an install that was cut short
  if (finalDir.exists) throw new LearningPackError("This learning pack version is already installed.");
  const tmp = new Directory(root, `.tmp-${Date.now()}`);
  try {
    tmp.create({ intermediates: true, idempotent: true });
    const tdb = new File(tmp, "learning.sqlite");
    await dbf.copy(tdb);
    if (tdb.size !== m.artifact.bytes || (await sha256File(tdb)) !== m.artifact.sha256) throw new LearningPackError("Hash check failed: the file is damaged or was changed.");
    new File(tmp, "manifest.json").write(mtext);
    const probe = await openChecked(tmp, m);
    await probe.closeAsync();
    new Directory(root, m.packId).create({ intermediates: true, idempotent: true });
    finalDir.create({ intermediates: true, idempotent: true });
    tdb.move(new File(finalDir, "learning.sqlite"));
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

export function removeLearningPack(packId: string, packVersion: string): void {
  const d = new Directory(learningDir(), packId, packVersion);
  if (d.exists) d.delete();
}

/**
 * Learning packs bundled in the APK (assets/learning-packs/<id>/{manifest.json,learning.sqlite}): installed on first launch or app
 * update with no user action. Absent folder = nothing bundled (the normal case until reviewed content exists). Manual import still works.
 * Problems are returned, never thrown. Pack versions the user imported are never replaced by a different pack id.
 */
async function installBundledLearningPacksInner(active: { packId: string; packVersion: string }): Promise<LearningPackIssue[]> {
  const issues: LearningPackIssue[] = [];
  const root = new Directory(Paths.bundle, "learning-packs");
  if (!root.exists) return issues;
  for (const d of root.list()) {
    if (!(d instanceof Directory)) continue;
    try {
      const mf = new File(d, "manifest.json"), dbf = new File(d, "learning.sqlite");
      const m = parseLearningManifest(await mf.text());
      const bad = bundledPackProblem(m);
      if (bad) throw new LearningPackError(bad);
      if (!dictionaryCompatible(m, active)) continue; // built for another dictionary version: leave it for later
      const idDir = new Directory(learningDir(), m.packId);
      const installed = idDir.exists ? idDir.list().filter((x) => x instanceof Directory && !x.name.startsWith(".")).map((x) => x.name) : [];
      const plan = bundledLearningPlan(installed, m.packVersion);
      if (!plan.install) continue;
      await installLearningPack([mf, dbf], active);
      for (const v of plan.removeOlder) removeLearningPack(m.packId, v);
    } catch (e: any) {
      issues.push({ where: `bundled/${d.name}`, message: String(e?.message ?? e) });
    }
  }
  return issues;
}

/** Runs with the install guard on, so a concurrent sweep cannot delete this install's half-written folder. */
export const installLearningPack = (picked: File[], active: { packId: string; packVersion: string }): Promise<LearningManifest> => guardInstall(() => installLearningPackInner(picked, active));

/** Runs with the install guard on, so a concurrent sweep cannot delete this install's half-written folder. */
export const installBundledLearningPacks = (active: { packId: string; packVersion: string }): Promise<LearningPackIssue[]> => guardInstall(() => installBundledLearningPacksInner(active));
