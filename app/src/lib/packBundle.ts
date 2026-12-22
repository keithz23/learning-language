// One .zip with several content packs: what to install, in which order. Pure (tested in Node); unzipping and installing is in packBundles.ts.
import { dbFileFor, detectKind, KIND_TEXT, type PackKind } from "./packManager.ts";

export type BundleFolder = { group: number; files: string[]; manifestText: string | null };
export type BundleStep = { group: number; kind: PackKind; packId: string; version: string; replace: boolean };
export type BundleResult = { installed: string[]; same: string[]; failed: Array<{ what: string; why: string }>; preview: boolean };
/** Packs that others refer to come first, so nothing shows as missing if the import stops halfway. */
const ORDER: PackKind[] = ["reading", "grammar", "curriculum", "audio"];
export const packLabel = (k: PackKind, id: string, v: string) => `${KIND_TEXT[k]} ${id} ${v}`;

/** `installedManifest` returns the manifest text of an installed copy, or null. Same text = same content (it holds the file's hash), so it is skipped. */
export function planBundle(folders: BundleFolder[], installedManifest: (k: PackKind, id: string, v: string) => string | null): { steps: BundleStep[]; same: string[]; failed: BundleResult["failed"]; preview: boolean } {
  const steps: BundleStep[] = [], same: string[] = [], failed: BundleResult["failed"] = [], seen = new Set<string>();
  let preview = false;
  for (const f of folders) {
    const what = `Folder ${f.group + 1}`;
    if (f.manifestText === null) { failed.push({ what, why: "manifest.json is missing" }); continue; }
    try {
      const kind = detectKind(f.manifestText), m = JSON.parse(f.manifestText), id = m.packId, v = m.packVersion;
      if (typeof id !== "string" || typeof v !== "string" || !/^[\w.-]{1,80}$/.test(id) || !/^[\w.-]{1,40}$/.test(v) || id.startsWith(".") || v.startsWith(".")) throw new Error("manifest.json has no valid pack id and version");
      const label = packLabel(kind, id, v);
      if (!f.files.includes(dbFileFor(kind))) throw new Error(`${dbFileFor(kind)} is missing`);
      if (seen.has(label)) throw new Error(`${label} is in the file twice`);
      seen.add(label);
      if (m.fixture !== false) preview = true;
      const old = installedManifest(kind, id, v);
      if (old === f.manifestText) same.push(label); else steps.push({ group: f.group, kind, packId: id, version: v, replace: old !== null });
    } catch (e: any) { failed.push({ what, why: String(e?.message ?? e) }); }
  }
  steps.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  return { steps, same, failed, preview };
}
export function bundleText(r: BundleResult): string {
  const out: string[] = [];
  if (r.installed.length) out.push(`Installed ${r.installed.length} ${r.installed.length === 1 ? "pack" : "packs"}: ${r.installed.join(", ")}.${r.preview ? " PREVIEW content: not reviewed yet, for testing only." : ""}`);
  if (r.same.length) out.push(`Already installed: ${r.same.join(", ")}.`);
  for (const f of r.failed) out.push(`Not installed: ${f.what}. ${f.why.replace(/\.?$/, ".")}`);
  return out.join("\n") || "This .zip file holds no content packs.";
}
