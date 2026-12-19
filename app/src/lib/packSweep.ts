// What to clean up after an interrupted pack install. Pure (tested in Node); the folder walking and deleting is in packFs.ts.
// Rules: only (a) `.tmp-*` staging folders and (b) a version folder with no manifest.json are ever removed. The manifest is written last, so a
// folder without one never held a usable pack. A folder that has a manifest is a valid or at least installed pack and is never removed here,
// and nothing at all is removed while an install is running in this process (its half-written folder must not be swept from under it).
export type Entry = { name: string; dir: boolean; hasManifest?: boolean; children?: Entry[] };

let running = 0;
export const installing = (): boolean => running > 0;
/** Wrap an install: while it runs, no sweep deletes anything. */
export async function guardInstall<T>(fn: () => Promise<T>): Promise<T> {
  running += 1;
  try { return await fn(); } finally { running -= 1; }
}

/** Relative paths ("name" or "pack/version") to delete. */
export function planSweep(root: Entry[], busy: boolean = installing()): string[] {
  if (busy) return [];
  const out: string[] = [];
  for (const d of root) {
    if (!d.dir) continue;
    if (d.name.startsWith(".tmp-")) { out.push(d.name); continue; }
    if (d.name.startsWith(".")) continue;
    for (const v of d.children ?? []) if (v.dir && !v.name.startsWith(".") && !v.hasManifest) out.push(`${d.name}/${v.name}`);
  }
  return out;
}
