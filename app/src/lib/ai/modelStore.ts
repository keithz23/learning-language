// Installed models on this phone: import from files the learner picks, list, remove. Uses the shared installer; this file is platform glue only.
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { requireNativeModule } from "expo-modules-core";
import { expoFs } from "../expoFs";
import { installPack, manifestComplete, PackInstallError, recover, removePack, type Fs } from "../packInstall";
import { guardInstall, installing } from "../packSweep";
import { checkFit, isGguf, ModelError, modelKey, parseModelManifest, type ModelManifest } from "./models";

const root = () => new Directory(Paths.document, "ai-models");
const rootPath = () => root().uri.replace(/\/+$/, "");
type Native = {
  copy(job: string, from: string, to: string): Promise<number>; sha256(job: string, uri: string): Promise<string>; head(uri: string, count: number): Promise<number[]>;
  cancel(job: string): void; memoryBytes(): number; addListener(name: "progress", f: (e: { job: string; bytes: number }) => void): { remove(): void };
};
const native = () => requireNativeModule<Native>("LearningFiles");
let jobs = 0;
/** Runs one native job; cancelling the signal stops it within one block. */
async function job<T>(run: (n: Native, id: string) => Promise<T>, signal?: AbortSignal, onBytes?: (n: number) => void): Promise<T> {
  if (signal?.aborted) throw new PackInstallError("Import cancelled.");
  const n = native(), id = `job-${++jobs}`, onAbort = () => n.cancel(id), sub = onBytes && n.addListener("progress", (e) => { if (e.job === id) onBytes(e.bytes); });
  signal?.addEventListener("abort", onAbort);
  try { return await run(n, id); }
  catch (e: any) { throw signal?.aborted ? new PackInstallError("Import cancelled.") : new PackInstallError(`The model file could not be read or stored. ${String(e?.message ?? e).split("Caused by: ").pop()}`); }
  finally { signal?.removeEventListener("abort", onAbort); sub?.remove(); }
}
/** The normal adapter, with native copying and hashing so that a file of several gigabytes shows progress and can be cancelled. */
const modelFs: Fs = { ...expoFs, copyFile: async (a, b, o) => { await job((n, id) => n.copy(id, a, b), o?.signal, o?.onBytes); }, sha256: (p, signal) => job((n, id) => n.sha256(id, p), signal) };
export type InstalledModel = { manifest: ModelManifest; path: string };
export async function listModels(): Promise<{ models: InstalledModel[]; issues: string[] }> {
  const models: InstalledModel[] = [], issues: string[] = [];
  if (!root().exists) return { models, issues };
  await recover(modelFs, rootPath(), (d) => manifestComplete(modelFs, d), installing()).catch(() => []);
  for (const id of root().list()) {
    if (!(id instanceof Directory) || id.name.startsWith(".")) continue;
    for (const v of id.list()) {
      if (!(v instanceof Directory)) continue;
      try { const m = parseModelManifest(new File(v, "manifest.json").textSync()); if (modelKey(m) !== `${id.name}/${v.name}`) throw new ModelError("The manifest does not match its folder."); models.push({ manifest: m, path: new File(v, m.artifact.path).uri }); }
      catch (e: any) { issues.push(`${id.name}/${v.name}: ${String(e?.message ?? e)}`); }
    }
  }
  return { models, issues };
}
/** Returns null when nothing was picked. The model file is read straight from where it is, so only one copy is written. */
export async function importModel(o: { runtime: string | null; signal: AbortSignal; onProgress: (step: "copy" | "verify", bytes: number, total: number) => void }): Promise<{ manifest: ModelManifest; warnings: string[] } | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: true, copyToCacheDirectory: false });
  if (r.canceled || !r.assets?.length) return null;
  const mf = r.assets.find((a) => a.name.endsWith(".json")), gg = r.assets.find((a) => a.name.endsWith(".gguf"));
  if (!mf || !gg) throw new ModelError(`Selected: ${r.assets.map((a) => a.name).join(", ")}. Select the model's manifest (.json) and its .gguf file together.`);
  const text = await new File(mf.uri).text(), m = parseModelManifest(text), size = gg.size ?? new File(gg.uri).size ?? 0;
  const fit = checkFit(m, { freeBytes: Paths.availableDiskSpace, fileBytes: size, runtime: o.runtime, ramBytes: native().memoryBytes() });
  if (fit.problems.length) throw new ModelError(fit.problems.join(" "));
  if (!isGguf(Uint8Array.from(await native().head(gg.uri, 8)))) throw new ModelError("The file is not a GGUF model.");
  await guardInstall(() => installPack(modelFs, { root: rootPath(), packId: m.modelId, packVersion: m.modelVersion, manifestText: text, direct: true, signal: o.signal, onProgress: (s, n) => o.onProgress(s, n, m.artifact.bytes), files: [{ name: m.artifact.path, source: gg.uri, bytes: m.artifact.bytes, sha256: m.artifact.sha256 }] }));
  return { manifest: m, warnings: fit.warnings };
}
export const removeModel = (m: ModelManifest): boolean => removePack(modelFs, rootPath(), m.modelId, m.modelVersion);
