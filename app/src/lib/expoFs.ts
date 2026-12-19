// Expo adapter for the pack installer's abstract Fs (packInstall.ts). Platform glue only; the rules and their crash tests are in packInstall.ts.
import { Directory, File } from "expo-file-system";
import { sha256File } from "./readingPacks";
import type { Fs } from "./packInstall.ts";

export const expoFs: Fs = {
  exists: (p) => new Directory(p).exists || new File(p).exists,
  isDir: (p) => new Directory(p).exists,
  list: (p) => new Directory(p).list().map((x) => x.name),
  mkdir: (p) => new Directory(p).create({ intermediates: true, idempotent: true }),
  remove: (p) => { const d = new Directory(p); if (d.exists) { d.delete(); return; } const f = new File(p); if (f.exists) f.delete(); },
  copyFile: async (a, b) => { const dest = new File(b); if (dest.exists) dest.delete(); await new File(a).copy(dest); },
  writeText: (p, t) => { const f = new File(p); if (!f.exists) f.create({ intermediates: true }); f.write(t); },
  readText: (p) => new File(p).textSync(),
  size: (p) => new File(p).size ?? 0,
  sha256: (p) => sha256File(new File(p)),
};
