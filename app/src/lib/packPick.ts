import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";

/** Result of asking the user for pack files. `files` is empty when nothing was chosen. */
export type PackPick = { files: File[]; names: string[] };

/**
 * Pick pack files with the system picker. expo-file-system's own picker asks Android for a persistable grant on every URI and reports ANY failure as
 * "cancelled" (providers that cannot grant it, e.g. some Downloads/Drive/OEM file managers, then look like a silent no-op). The document picker copies
 * the bytes to the app cache instead, so no grant is needed. Files are re-copied under their real names because the installers match by name.
 * Copy only, never move.
 */
export async function pickPackFiles(): Promise<PackPick> {
  const r = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: true, copyToCacheDirectory: true });
  if (r.canceled || !r.assets?.length) return { files: [], names: [] };
  const dir = new Directory(Paths.cache, "pack-import");
  if (dir.exists) dir.delete();
  dir.create();
  const files: File[] = [];
  for (const a of r.assets) {
    const name = a.name.replace(/[\\/]/g, "_");
    const dest = new File(dir, name);
    const src = new File(a.uri);
    await src.copy(dest);
    try { src.delete(); } catch { /* the cache copy is disposable */ }
    files.push(dest);
  }
  return { files, names: r.assets.map((a) => a.name) };
}

/** Remove the temporary copies once an import has finished (or failed). */
export function clearPackPick() {
  try { const dir = new Directory(Paths.cache, "pack-import"); if (dir.exists) dir.delete(); } catch { /* best effort */ }
}
