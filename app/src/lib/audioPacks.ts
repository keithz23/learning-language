// Installed audio packs on the device: install (verified, atomic), look up clips for a passage, extract one clip to a cache file to play it.
// Separate from reading packs (a reading pack never changes). A broken pack is skipped, never fatal. Platform glue; rules are in audioPack.ts.
import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { AudioManifest, AudioPackError, ClipRow, parseAudioManifest } from "./audioPack.ts";
import { guardInstall } from "./packSweep.ts";
import { installPackFiles, PackInstallError, removePackFolder, sweepInterrupted } from "./packFs.ts";
import { sha256File } from "./readingPacks";

export const audioDir = () => new Directory(Paths.document, "audio-packs");
const cacheDir = () => new Directory(Paths.cache, "audio-clips");
const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
export type InstalledAudio = { manifest: AudioManifest; dir: Directory };

async function openRo(dir: Directory): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync("audio.sqlite", { useNewConnection: true }, toPath(dir.uri));
  await db.execAsync("PRAGMA query_only = ON");
  return db;
}

export function listAudioPacks(): { packs: InstalledAudio[]; issues: string[] } {
  const packs: InstalledAudio[] = [], issues: string[] = [];
  const root = audioDir();
  if (!root.exists) return { packs, issues };
  sweepInterrupted(root);
  for (const idDir of root.list()) {
    if (!(idDir instanceof Directory) || idDir.name.startsWith(".")) continue;
    for (const v of idDir.list()) {
      if (!(v instanceof Directory) || v.name.startsWith(".")) continue;
      try {
        const m = parseAudioManifest(new File(v, "manifest.json").textSync());
        const f = new File(v, "audio.sqlite");
        if (m.packId !== idDir.name || m.packVersion !== v.name) throw new AudioPackError("manifest does not match its folder");
        if (!f.exists || f.size !== m.artifact.bytes) throw new AudioPackError("database missing or size differs from the manifest");
        packs.push({ manifest: m, dir: v });
      } catch (e: any) { issues.push(`${idDir.name}/${v.name}: ${String(e?.message ?? e)}`); }
    }
  }
  return { packs, issues };
}

/** Clips for one passage (stable id) across installed audio packs. Approved clips come before preview ones. */
export async function clipsForPassage(passageRef: string): Promise<Array<ClipRow & { packId: string; packDir: string; fixture: boolean }>> {
  const out: Array<ClipRow & { packId: string; packDir: string; fixture: boolean }> = [];
  for (const p of listAudioPacks().packs) {
    let db: SQLite.SQLiteDatabase | null = null;
    try {
      db = await openRo(p.dir);
      const rows = await db.getAllAsync<any>(
        `SELECT id, sentence_ord, locale, format, duration_ms, start_ms, end_ms, sha256, bytes, origin, review_status, voice, license FROM audio_clip WHERE passage_ref = ?`, [passageRef]);
      for (const r of rows) out.push({ id: r.id, sentenceOrd: r.sentence_ord, locale: r.locale, format: r.format, durationMs: r.duration_ms, startMs: r.start_ms, endMs: r.end_ms,
        sha256: r.sha256, bytes: r.bytes, origin: r.origin, reviewStatus: r.review_status, voice: r.voice, license: r.license, packId: p.manifest.packId, packDir: p.dir.uri, fixture: p.manifest.fixture });
    } catch { /* a damaged pack contributes nothing */ } finally { await db?.closeAsync().catch(() => {}); }
  }
  return out.sort((a, b) => (a.reviewStatus === b.reviewStatus ? 0 : a.reviewStatus === "approved" ? -1 : 1));
}

/** passage id -> number of sentence-level clips available (and whether any come from a preview/generated pack). One query per installed pack. */
export async function audioAvailability(): Promise<Map<string, { sentences: number; preview: boolean }>> {
  const out = new Map<string, { sentences: number; preview: boolean }>();
  for (const p of listAudioPacks().packs) {
    let db: SQLite.SQLiteDatabase | null = null;
    try {
      db = await openRo(p.dir);
      const rows = await db.getAllAsync<{ passage_ref: string; n: number; prev: number }>(
        "SELECT passage_ref, COUNT(DISTINCT sentence_ord) AS n, MAX(review_status <> 'approved' OR origin <> 'recorded') AS prev FROM audio_clip WHERE sentence_ord IS NOT NULL GROUP BY passage_ref");
      for (const r of rows) { const o = out.get(r.passage_ref); out.set(r.passage_ref, { sentences: Math.max(o?.sentences ?? 0, r.n), preview: (o?.preview ?? false) || r.prev === 1 }); }
    } catch { /* skip a damaged pack */ } finally { await db?.closeAsync().catch(() => {}); }
  }
  return out;
}

/** Write one clip to the cache and return its path. The bytes are re-hashed against the pack's recorded sha256 first. */
export async function extractClip(c: { id: string; format: string; sha256: string; packDir: string }): Promise<string> {
  const target = new File(cacheDir(), `${c.sha256}.${c.format}`);
  if (target.exists) return toPath(target.uri);
  const db = await openRo(new Directory(c.packDir));
  try {
    const r = await db.getFirstAsync<{ data: Uint8Array }>("SELECT data FROM audio_clip WHERE id = ?", [c.id]);
    if (!r) throw new AudioPackError("clip not found");
    if (bytesToHex(sha256(r.data)) !== c.sha256) throw new AudioPackError("clip failed its hash check");
    cacheDir().create({ intermediates: true, idempotent: true });
    target.write(r.data);
    return toPath(target.uri);
  } finally { await db.closeAsync().catch(() => {}); }
}
export function clearAudioCache(): void { const d = cacheDir(); if (d.exists) d.delete(); }

async function installInner(picked: File[], replace = false): Promise<AudioManifest> {
  const mf = picked.find((f) => f.name === "manifest.json"), dbf = picked.find((f) => f.name === "audio.sqlite");
  if (!mf || !dbf) throw new AudioPackError("Select both manifest.json and audio.sqlite.");
  const mtext = await mf.text();
  const m = parseAudioManifest(mtext);
  if ((dbf.size ?? -1) !== m.artifact.bytes) throw new AudioPackError("audio.sqlite size does not match the manifest.");
  const root = audioDir();
  root.create({ intermediates: true, idempotent: true });
  try {
    await installPackFiles({ root, packId: m.packId, packVersion: m.packVersion, manifestText: mtext, replace, files: [{ name: "audio.sqlite", picked: dbf, bytes: m.artifact.bytes, sha256: m.artifact.sha256 }],
      verify: async (dir) => {
        const probe = await openRo(dir);
        try {
          if ((await probe.getFirstAsync<{ integrity_check: string }>("PRAGMA integrity_check"))?.integrity_check !== "ok") throw new AudioPackError("integrity check failed");
          const meta = Object.fromEntries((await probe.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM au_meta")).map((r) => [r.key, r.value]));
          if (meta.pack_id !== m.packId || meta.pack_version !== m.packVersion || meta.fixture !== String(m.fixture)) throw new AudioPackError("au_meta does not match the manifest");
          // Defence in depth: the builder refuses these in a production pack, but a pack is untrusted input.
          if (!m.fixture && (await probe.getFirstAsync("SELECT 1 AS x FROM audio_clip WHERE review_status <> 'approved' OR origin <> 'recorded' LIMIT 1")))
            throw new AudioPackError("A production audio pack may hold only reviewed, recorded audio.");
        } finally { await probe.closeAsync(); }
      } });
  } catch (e) { if (e instanceof PackInstallError) throw new AudioPackError(e.message); throw e; }
  return m;
}
export const installAudioPack = (picked: File[], replace = false): Promise<AudioManifest> => guardInstall(() => installInner(picked, replace));
export function removeAudioPack(packId: string, packVersion: string): void { removePackFolder(audioDir(), packId, packVersion); }
