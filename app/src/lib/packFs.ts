import { Directory, File } from "expo-file-system";
import { Entry, planSweep } from "./packSweep.ts";

/** Clean up what an install cut short leaves behind (see packSweep.ts for the rules). Holds no user data. Failures are ignored: the next launch retries. */
export function sweepInterrupted(root: Directory): void {
  try {
    const entries: Entry[] = root.list().map((d) => d instanceof Directory
      ? { name: d.name, dir: true, children: d.name.startsWith(".") ? [] : d.list().map((v) => v instanceof Directory ? { name: v.name, dir: true, hasManifest: new File(v, "manifest.json").exists } : { name: v.name, dir: false }) }
      : { name: d.name, dir: false });
    for (const rel of planSweep(entries)) {
      const parts = rel.split("/");
      const t = new Directory(root, ...parts);
      if (t.exists) t.delete();
    }
  } catch {}
}
