// Pack import + activation (high-risk code: any failure must leave the previously active pack untouched).
import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { isSafeName, Manifest, PackImportError, parseManifest } from "./logic";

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
  const t0 = Date.now();
  const manifestFile = picked.find((f) => f.name === "manifest.json");
  const dbFile = picked.find((f) => f.name === "content.sqlite");
  if (!manifestFile || !dbFile)
    throw new PackImportError("Select both manifest.json and content.sqlite.");
  const manifest = parseManifest(await manifestFile.text());
  if ((dbFile.size ?? -1) !== manifest.file.bytes)
    throw new PackImportError(
      "content.sqlite size does not match the manifest",
    );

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
    onProgress({ phase: "copy" });
    const tc = Date.now();
    await dbFile.copy(tmp);
    const copyMs = Date.now() - tc;
    if (tmp.size !== manifest.file.bytes)
      throw new PackImportError(
        "copied file has the wrong size (interrupted copy?)",
      );

    const th = Date.now();
    const digest = await sha256File(tmp, (done, total) =>
      onProgress({ phase: "hash", done, total }),
    );
    const hashMs = Date.now() - th;
    if (digest !== manifest.file.sha256)
      throw new PackImportError(
        "SHA-256 mismatch: the pack is corrupt or was modified",
      );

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
    ptmp.move(currentFile());
    const pack = getActivePack();
    if (!pack) throw new PackImportError("activation failed verification");
    return {
      pack,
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
