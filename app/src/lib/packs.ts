// Pack import + activation (high-risk code: any failure must leave the previously active pack untouched).
import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { isSafeName, Manifest, PackImportError, parseManifest, shouldInstallBundled, staleVersionsToDelete } from "./logic";

export type ActivePack = {
  packId: string;
  packVersion: string;
  dirUri: string;
  bytes: number;
};
export type Progress = {
  phase: "copy" | "hash" | "check" | "activate";
  done?: number;
  total?: number;
};
export type ImportTimings = {
  copyMs: number;
  hashMs: number;
  checkMs: number;
  totalMs: number;
};

const CHUNK = 4 * 1024 * 1024;
const FREE_SPACE_FACTOR = 1.15;

export const packsDir = () => new Directory(Paths.document, "packs");
const currentFile = () => new File(packsDir(), "current.json");
const toPath = (uri: string) =>
  uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri;
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export function ensurePacksDir(): void {
  packsDir().create({ intermediates: true, idempotent: true });
}

/** Remove leftovers of interrupted imports. Never touches the active pack. */
export function sweepTemp(): void {
  const root = packsDir();
  if (!root.exists) return;
  for (const item of root.list()) {
    if (item.name.startsWith(".tmp-")) {
      try {
        item.delete();
      } catch {}
    } else if (item instanceof Directory) {
      for (const child of item.list()) {
        if (child.name.startsWith(".tmp-")) {
          try {
            child.delete();
          } catch {}
        }
      }
    }
  }
}

/** Read current.json and make sure the pointed-to file still exists with the recorded size. */
export function getActivePack(): ActivePack | null {
  const cur = currentFile();
  if (!cur.exists) return null;
  try {
    const j = JSON.parse(cur.textSync());
    if (
      !isSafeName(j.packId) ||
      !isSafeName(j.packVersion) ||
      !Number.isSafeInteger(j.bytes)
    )
      return null;
    const dir = new Directory(packsDir(), j.packId, j.packVersion);
    const db = new File(dir, "content.sqlite");
    if (!db.exists || db.size !== j.bytes) return null;
    return {
      packId: j.packId,
      packVersion: j.packVersion,
      dirUri: dir.uri,
      bytes: j.bytes,
    };
  } catch {
    return null;
  }
}

async function sha256File(
  file: File,
  onProgress: (done: number, total: number) => void,
): Promise<string> {
  const h = file.open();
  try {
    const total = h.size ?? 0;
    const hash = sha256.create();
    let done = 0;
    for (;;) {
      const chunk = h.readBytes(CHUNK);
      if (chunk.length === 0) break;
      hash.update(chunk);
      done += chunk.length;
      onProgress(done, total);
      await tick();
    }
    return bytesToHex(hash.digest());
  } finally {
    h.close();
  }
}

async function checkDatabase(
  dir: Directory,
  name: string,
  m: Manifest,
): Promise<void> {
  const db = await SQLite.openDatabaseAsync(
    name,
    { useNewConnection: true },
    toPath(dir.uri),
  );
  try {
    await db.execAsync("PRAGMA query_only = ON");
    const qc = await db.getFirstAsync<{ quick_check: string }>(
      "PRAGMA quick_check(1)",
    );
    if (qc?.quick_check !== "ok")
      throw new PackImportError(
        `database quick_check failed: ${qc?.quick_check}`,
      );
    const rows = await db.getAllAsync<{ key: string; value: string }>(
      "SELECT key, value FROM schema_meta",
    );
    const meta = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    if (meta.pack_id !== m.packId || meta.pack_version !== m.packVersion)
      throw new PackImportError(
        "pack id/version inside the database disagree with the manifest",
      );
    if (meta.profile !== "device")
      throw new PackImportError("database is not a device-profile pack");
    if (meta.fixture !== "false")
      throw new PackImportError("database is flagged as a fixture");
    if (String(m.schemaVersion) !== meta.schema_version)
      throw new PackImportError("schema version disagrees with the manifest");
    const lx = await db.getFirstAsync<{ n: number }>(
      "SELECT count(*) AS n FROM lexeme",
    );
    if (!lx || lx.n <= 0) throw new PackImportError("pack contains no lexemes");
  } finally {
    await db.closeAsync();
  }
}

/** Import `manifest.json` + `content.sqlite` (picked by the user). Returns timings for evidence. */
export async function importPack(
  picked: File[],
  onProgress: (p: Progress) => void,
): Promise<{ pack: ActivePack; timings: ImportTimings }> {
  const manifestFile = picked.find((f) => f.name === "manifest.json");
  const dbFile = picked.find((f) => f.name === "content.sqlite");
  if (!manifestFile || !dbFile)
    throw new PackImportError("Select both manifest.json and content.sqlite.");
  const manifest = parseManifest(await manifestFile.text());
  if ((dbFile.size ?? -1) !== manifest.file.bytes)
    throw new PackImportError(
      "content.sqlite size does not match the manifest",
    );
  return installPack(manifest, dbFile, onProgress, { verifyHash: true });
}

/**
 * Copy, verify and activate a pack. `verifyHash: false` is for the pack bundled inside the app: its bytes are protected
 * by the APK signature and checked at build time, so first launch checks size and database integrity only.
 */
async function installPack(
  manifest: Manifest,
  dbFile: File,
  onProgress: (p: Progress) => void,
  opts: { verifyHash: boolean },
): Promise<{ pack: ActivePack; timings: ImportTimings }> {
  const t0 = Date.now();

  const active = getActivePack();
  if (
    active &&
    active.packId === manifest.packId &&
    active.packVersion === manifest.packVersion
  ) {
    const stored = new File(
      new Directory(packsDir(), manifest.packId, manifest.packVersion),
      "manifest.json",
    );
    let same = false;
    try {
      same =
        parseManifest(stored.textSync()).file.sha256 === manifest.file.sha256;
    } catch {}
    if (!same)
      throw new PackImportError(
        "This pack id/version is already active with different content; refusing to replace it.",
      );
    return {
      pack: active,
      timings: { copyMs: 0, hashMs: 0, checkMs: 0, totalMs: Date.now() - t0 },
    };
  }

  ensurePacksDir();
  sweepTemp();
  const free = Paths.availableDiskSpace;
  if (free < manifest.file.bytes * FREE_SPACE_FACTOR)
    throw new PackImportError(
      `Not enough free storage: need about ${Math.ceil((manifest.file.bytes * FREE_SPACE_FACTOR) / 1048576)} MiB.`,
    );

  const idDir = new Directory(packsDir(), manifest.packId);
  idDir.create({ intermediates: true, idempotent: true });
  const tmpName = `.tmp-${Date.now()}.sqlite`;
  const tmp = new File(idDir, tmpName);
  let activated = false;
  try {
    onProgress({ phase: "copy", done: 0, total: manifest.file.bytes });
    const tc = Date.now();
    const poll = setInterval(() => {
      try {
        onProgress({ phase: "copy", done: Math.min(tmp.size ?? 0, manifest.file.bytes), total: manifest.file.bytes });
      } catch {}
    }, 300);
    try {
      await dbFile.copy(tmp);
    } finally {
      clearInterval(poll);
    }
    const copyMs = Date.now() - tc;
    if (tmp.size !== manifest.file.bytes)
      throw new PackImportError(
        "copied file has the wrong size (interrupted copy?)",
      );

    const th = Date.now();
    if (opts.verifyHash) {
      const digest = await sha256File(tmp, (done, total) =>
        onProgress({ phase: "hash", done, total }),
      );
      if (digest !== manifest.file.sha256)
        throw new PackImportError(
          "SHA-256 mismatch: the pack is corrupt or was modified",
        );
    }
    const hashMs = Date.now() - th;

    onProgress({ phase: "check" });
    const tq = Date.now();
    await checkDatabase(idDir, tmpName, manifest);
    const checkMs = Date.now() - tq;

    onProgress({ phase: "activate" });
    const verDir = new Directory(idDir, manifest.packVersion);
    if (verDir.exists) verDir.delete(); // stale, not active (checked above)
    verDir.create({ intermediates: true, idempotent: true });
    const finalFile = new File(verDir, "content.sqlite");
    tmp.move(finalFile);
    activated = true;
    new File(verDir, "manifest.json").write(
      JSON.stringify({ ...manifest, importedAt: new Date().toISOString() }),
    );
    // The pointer is written last, atomically (temp file then rename).
    const ptmp = new File(packsDir(), ".tmp-current.json");
    ptmp.write(
      JSON.stringify({
        packId: manifest.packId,
        packVersion: manifest.packVersion,
        bytes: manifest.file.bytes,
      }),
    );
    // File.move does not replace an existing file on Android, so on an upgrade the old pointer stayed in place.
    const cur = currentFile();
    if (cur.exists) {
      cur.write(JSON.stringify({ packId: manifest.packId, packVersion: manifest.packVersion, bytes: manifest.file.bytes }));
      try { ptmp.delete(); } catch {}
    } else ptmp.move(cur);
    const isNew = (p: ActivePack | null) => !!p && p.packId === manifest.packId && p.packVersion === manifest.packVersion;
    let pack = getActivePack();
    for (let i = 0; !isNew(pack) && i < 8; i++) {
      await new Promise((r) => setTimeout(r, 300));
      pack = getActivePack();
    }
    if (!isNew(pack)) {
      const f = new File(verDir, "content.sqlite");
      throw new PackImportError(`activation failed verification (file exists=${f.exists}, size=${f.size}, expected=${manifest.file.bytes}, pointer exists=${currentFile().exists})`);
    }
    return {
      pack: pack!,
      timings: { copyMs, hashMs, checkMs, totalMs: Date.now() - t0 },
    };
  } catch (e) {
    try {
      if (tmp.exists) tmp.delete();
    } catch {}
    if (activated) {
      // pointer never switched (or switch failed): remove the unreferenced new version dir
      const cur = getActivePack();
      if (
        !cur ||
        cur.packId !== manifest.packId ||
        cur.packVersion !== manifest.packVersion
      ) {
        try {
          new Directory(idDir, manifest.packVersion).delete();
        } catch {}
      }
    }
    throw e;
  }
}

/** Delete every imported pack (user data lives in user.sqlite and is untouched). Caller must close the content DB first. */
export function removeAllPacks(): void {
  const d = packsDir();
  if (d.exists) d.delete();
  ensurePacksDir();
}

// ---- Pack bundled inside the app (Android asset `pack/`) ----
const bundledDir = () => new Directory(Paths.bundle, "pack");

/** Manifest of the pack shipped inside the app, or null when this build has none. Throws if it exists but cannot be read. */
export function getBundledManifest(): Manifest | null {
  const f = new File(bundledDir(), "manifest.json");
  return f.exists ? parseManifest(f.textSync()) : null;
}

/** Right after an install the system is busy optimising the app and asset reads can fail transiently, so retry before giving up. */
async function readBundledManifest(): Promise<Manifest | null> {
  let last: unknown = null;
  for (let i = 0; i < 5; i++) {
    try {
      const m = getBundledManifest();
      if (m) return m;
      last = null;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  if (last) throw last;
  return null;
}

/** Install the bundled pack if needed (first launch or app update). Older versions of the same pack are removed afterwards; user.sqlite is never touched. */
let bundledInstall: Promise<ActivePack | null> | null = null;
export function ensureBundledPack(onProgress: (p: Progress) => void): Promise<ActivePack | null> {
  // Single-flight: if the provider loads twice (remount, reload), both callers share one install.
  // A second concurrent install would sweep the first one's temp file mid-copy.
  bundledInstall ??= ensureBundledPackOnce(onProgress).finally(() => { bundledInstall = null; });
  return bundledInstall;
}
async function ensureBundledPackOnce(onProgress: (p: Progress) => void): Promise<ActivePack | null> {
  const active = getActivePack();
  // With a usable pack that is already current there is nothing to wait for; only retry when the answer matters.
  const bundled = active ? (() => { try { return getBundledManifest(); } catch { return null; } })() : await readBundledManifest();
  if (!active && !bundled) throw new Error("the built-in dictionary was not found in this app build (assets/pack/manifest.json)");
  if (!shouldInstallBundled(active, bundled)) return active;
  const m = bundled!;
  ensurePacksDir();
  sweepTemp();
  const { pack } = await installPack(m, new File(bundledDir(), "content.sqlite"), onProgress, { verifyHash: false }).catch((e) => {
    throw new Error(`installing the built-in dictionary failed: ${String((e as any)?.message ?? e)}`);
  });
  try {
    const dirs = new Directory(packsDir(), m.packId).list().filter((i): i is Directory => i instanceof Directory);
    for (const name of staleVersionsToDelete(dirs.map((d) => d.name), m.packVersion, getActivePack())) dirs.find((d) => d.name === name)!.delete();
  } catch {}
  return pack;
}
