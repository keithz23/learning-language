// Installs every pack from one .zip file. Each pack goes through the same checks as a single import; this file only unpacks and orders them.
import { requireNativeModule } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { audioDir, installAudioPack } from "./audioPacks";
import { curriculumDir, installCurriculumPack } from "./curriculumPacks";
import { grammarDir, installGrammarPack } from "./grammarPacks";
import { packLabel, planBundle, type BundleFolder, type BundleResult } from "./packBundle";
import { dbFileFor, type PackKind } from "./packManager";
import { installReadingPack, readingDir, type ReadingPackIssue } from "./readingPacks";

type Dictionary = { packId: string; packVersion: string };
type Native = {
  unpackBundle(job: string, from: string, to: string, maxBytes: number): Promise<Array<{ group: number; name: string }>>;
  head(uri: string, count: number): Promise<number[]>; sha256(job: string, uri: string): Promise<string>;
  hasAsset(name: string): boolean; applicationId(): string;
};
const native = () => requireNativeModule<Native>("LearningFiles");
const ROOT: Record<PackKind, () => Directory> = { reading: readingDir, grammar: grammarDir, curriculum: curriculumDir, audio: audioDir };
const KEEP_FREE = 200 * 1024 * 1024; // installing needs a second copy for a moment

export const isZip = async (f: File): Promise<boolean> => { const h = await native().head(f.uri, 4); return h[0] === 0x50 && h[1] === 0x4b && h[2] === 3 && h[3] === 4; };

async function installFrom(uri: string, dictionary: Dictionary | null): Promise<BundleResult> {
  const tmp = new Directory(Paths.cache, "pack-bundle");
  if (tmp.exists) tmp.delete();
  tmp.create();
  try {
    const limit = Math.max(0, Math.min(2 * 1024 ** 3, (Paths.availableDiskSpace - KEEP_FREE) / 3)); // unpacked + staged + installed
    const entries = await native().unpackBundle("pack-bundle", uri, tmp.uri, limit);
    const groups = [...new Set(entries.map((e) => e.group))], folders: BundleFolder[] = [];
    for (const g of groups) { const files = entries.filter((e) => e.group === g).map((e) => e.name), mf = new File(tmp, String(g), "manifest.json"); folders.push({ group: g, files, manifestText: mf.exists ? await mf.text() : null }); }
    const plan = planBundle(folders, (k, id, v) => { const f = new File(ROOT[k](), id, v, "manifest.json"); return f.exists ? f.textSync() : null; });
    const installed: string[] = [], failed = [...plan.failed];
    for (const s of plan.steps) {
      const what = packLabel(s.kind, s.packId, s.version), files = [new File(tmp, String(s.group), "manifest.json"), new File(tmp, String(s.group), dbFileFor(s.kind))];
      try {
        if (s.kind === "reading") { if (!dictionary) throw new Error("The dictionary is not ready yet"); await installReadingPack(files, dictionary, s.replace); }
        else if (s.kind === "grammar") await installGrammarPack(files, s.replace);
        else if (s.kind === "curriculum") await installCurriculumPack(files, s.replace);
        else await installAudioPack(files, s.replace);
        installed.push(what);
      } catch (e: any) { failed.push({ what, why: String(e?.message ?? e) }); } // one bad pack does not stop the others
    }
    return { installed, same: plan.same, failed, preview: plan.preview };
  } finally { try { if (tmp.exists) tmp.delete(); } catch { /* cache: replaced by the next import */ } }
}
export const importBundle = (f: File, dictionary: Dictionary | null) => installFrom(f.uri, dictionary);

const ASSET = "preview-packs.zip";
/**
 * Preview build only (plugins/withPreviewBuild.js): installs the unreviewed drafts that this one build carries. The default build has no such file, and the
 * application id is checked as well, so drafts cannot reach a normal install. Runs once per bundle: a pack the learner removes stays removed.
 */
export async function installPreviewBundle(dictionary: Dictionary): Promise<ReadingPackIssue[]> {
  try {
    if (!native().applicationId().endsWith(".preview") || !native().hasAsset(ASSET)) return [];
    const mark = new File(Paths.document, "preview-bundle.txt"), sha = await native().sha256("preview-hash", `asset:${ASSET}`);
    if (mark.exists && mark.textSync() === sha) return [];
    const r = await installFrom(`asset:${ASSET}`, dictionary);
    if (!r.failed.length) { if (!mark.exists) mark.create(); mark.write(sha); } // otherwise try again at the next start
    return r.failed.map((f) => ({ where: `preview/${f.what}`, message: f.why }));
  } catch (e: any) { return [{ where: "preview", message: String(e?.message ?? e) }]; }
}
