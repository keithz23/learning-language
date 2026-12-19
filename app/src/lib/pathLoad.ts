// App-side composition for the path screens and the home plan: installed units + reading pack passages + the learner's history. Platform glue.
import type { SQLiteDatabase } from "expo-sqlite";
import { listUnits, getUnit } from "./curriculumPacks";
import { curriculumEvidence, loadPathView, type PathView } from "./curriculumData.ts";
import { listPassages, type PackPassage } from "./readingPack";
import type { CurEvidence } from "./plan.ts";

type Lang = "en" | "zh";
type ReadingPack = { db: SQLiteDatabase; manifest: { packId: string; packVersion: string } };
/** passage id -> reading pack id, across installed reading packs (the activity screens need the pack to open a passage). */
export async function passagePackMap(reading: ReadingPack[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (const pk of reading) { try { for (const p of (await listPassages(pk.db, pk.manifest)) as PackPassage[]) m.set(p.id, p.packId); } catch { /* skip a damaged pack */ } }
  return m;
}
export async function loadPath(user: SQLiteDatabase, lang: Lang, now = new Date()): Promise<PathView> {
  return loadPathView(user, lang, { units: await listUnits(lang), getUnit }, now);
}
export async function curriculumFor(user: SQLiteDatabase, lang: Lang, reading: ReadingPack[], now = new Date()): Promise<CurEvidence> {
  const [view, packs] = await Promise.all([loadPath(user, lang, now), passagePackMap(reading)]);
  return curriculumEvidence(view, { passagePack: (id) => packs.get(id) });
}
