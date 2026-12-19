// Platform listing for the pack manager: every installed reading/audio/grammar/curriculum pack as a PackRow, plus the damaged ones as issues. Platform glue; rules in packManager.ts.
import { Directory, File } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { listAudioPacks } from "./audioPacks";
import { listGrammarPacks } from "./grammarPacks";
import { listCurriculumPacks } from "./curriculumPacks";
import { readingDir, sweepInterrupted } from "./readingPacks";
import { parseReadingManifest } from "./readingPack";
import type { PackRow } from "./packManager.ts";

const toPath = (uri: string) => (uri.startsWith("file://") ? decodeURI(uri.slice(7)) : uri);
async function count(dir: Directory, file: string, sql: string): Promise<number | null> {
  let db: SQLite.SQLiteDatabase | null = null;
  try { db = await SQLite.openDatabaseAsync(file, { useNewConnection: true }, toPath(dir.uri)); await db.execAsync("PRAGMA query_only = ON"); return (await db.getFirstAsync<{ n: number }>(sql))?.n ?? null; }
  catch { return null; } finally { await db?.closeAsync().catch(() => {}); }
}
const langs = (locales: string[]) => [...new Set(locales.map((l) => (l.startsWith("zh") ? "zh" : "en")))];

export async function listAllPacks(): Promise<{ rows: PackRow[]; issues: string[] }> {
  const rows: PackRow[] = [], issues: string[] = [];
  const g = listGrammarPacks();
  for (const p of g.packs) {
    const n = await count(p.dir, "grammar.sqlite", "SELECT COUNT(*) AS n FROM concept");
    const e = await count(p.dir, "grammar.sqlite", "SELECT COUNT(*) AS n FROM exercise");
    rows.push({ kind: "grammar", packId: p.manifest.packId, version: p.manifest.packVersion, languages: p.manifest.languages, fixture: p.manifest.fixture, bytes: p.manifest.artifact.bytes,
      coverage: n === null ? "unreadable" : `${n} lessons, ${e ?? 0} exercises`, needs: [{ kind: "dictionary", packId: p.manifest.dictionaryPack.packId }, ...(p.manifest.readingPack ? [{ kind: "reading" as const, packId: p.manifest.readingPack.packId }] : [])] });
  }
  issues.push(...g.issues.map((i) => `grammar ${i}`));
  const c = listCurriculumPacks();
  for (const p of c.packs) {
    const u = await count(p.dir, "curriculum.sqlite", "SELECT COUNT(*) AS n FROM unit");
    const a = await count(p.dir, "curriculum.sqlite", "SELECT COUNT(*) AS n FROM activity");
    const m = p.manifest;
    rows.push({ kind: "curriculum", packId: m.packId, version: m.packVersion, languages: m.languages, fixture: m.fixture, bytes: m.artifact.bytes, coverage: u === null ? "unreadable" : `${u} units, ${a ?? 0} activities`,
      needs: [{ kind: "dictionary", packId: m.dictionaryPack.packId }, ...(m.readingPack ? [{ kind: "reading" as const, packId: m.readingPack.packId }] : []), ...(m.grammarPack ? [{ kind: "grammar" as const, packId: m.grammarPack.packId }] : [])] });
  }
  issues.push(...c.issues.map((i) => `curriculum ${i}`));
  const a = listAudioPacks();
  for (const p of a.packs) {
    const n = await count(p.dir, "audio.sqlite", "SELECT COUNT(*) AS n FROM audio_clip");
    rows.push({ kind: "audio", packId: p.manifest.packId, version: p.manifest.packVersion, languages: langs(p.manifest.locales), fixture: p.manifest.fixture, bytes: p.manifest.artifact.bytes,
      coverage: n === null ? "unreadable" : `${n} clips`, needs: [{ kind: "reading", packId: p.manifest.readingPack.packId }] });
  }
  issues.push(...a.issues.map((i) => `audio ${i}`));
  const root = readingDir();
  if (root.exists) {
    sweepInterrupted(root);
    for (const idDir of root.list()) {
      if (!(idDir instanceof Directory) || idDir.name.startsWith(".")) continue;
      for (const v of idDir.list()) {
        if (!(v instanceof Directory) || v.name.startsWith(".")) continue;
        try {
          const m = parseReadingManifest(new File(v, "manifest.json").textSync());
          const f = new File(v, "reading.sqlite");
          if (!f.exists || f.size !== m.artifact.bytes) throw new Error("database missing or size differs from the manifest");
          const n = await count(v, "reading.sqlite", "SELECT COUNT(*) AS n FROM passage");
          rows.push({ kind: "reading", packId: m.packId, version: m.packVersion, languages: langs(m.locales), fixture: m.fixture, bytes: m.artifact.bytes, coverage: n === null ? "unreadable" : `${n} passages`, needs: [{ kind: "dictionary", packId: m.dictionaryPack.packId }] });
        } catch (e: any) { issues.push(`reading ${idDir.name}/${v.name}: ${String(e?.message ?? e)}`); }
      }
    }
  }
  return { rows, issues };
}
