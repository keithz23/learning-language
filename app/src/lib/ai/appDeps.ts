// Connects the AI layer to this app: installed packs, the AI store, the build's network permission, and the provider the learner chose. Glue only.
import * as SQLite from "expo-sqlite";
import { PermissionsAndroid, Platform } from "react-native";
import { getDetail, search } from "../contentDb";
import { getUnit } from "../curriculumPacks";
import { findExercise, getConcept } from "../grammarPacks";
import type { OpenReadingPack } from "../readingPacks";
import type { KnowledgeDeps } from "./knowledge";
import type { InstalledModel } from "./modelStore";
import { modelKey } from "./models";
import type { AiPrefs } from "./prefs";
import { deviceProvider, disabledProvider, localServerProvider, mockProvider, type DeviceRuntime } from "./providers";
import { AI_DB_SQL, sqliteAiStore, type AiStore } from "./store";
import type { AiProvider } from "./types";

/** No in-app inference engine is linked in this phase. A later build sets this; everything else already goes through the interface. */
export const DEVICE_RUNTIME: DeviceRuntime | null = null;
/** Asks Android whether this build holds INTERNET. The default build does not declare it, so network providers are refused there by fact, not by a flag. */
export const hasNetworkPermission = (): Promise<boolean> =>
  Platform.OS === "android" ? PermissionsAndroid.check("android.permission.INTERNET" as any).catch(() => false) : Promise.resolve(false);

export function knowledgeDeps(content: SQLite.SQLiteDatabase, reading: OpenReadingPack[]): KnowledgeDeps {
  return {
    search: (w) => search(content, w), detail: (id) => getDetail(content, id), concept: getConcept,
    passage: async (id) => {
      for (const p of reading) {
        const r = await p.db.getFirstAsync<{ title: string }>("SELECT title FROM passage WHERE id = ?", [id]).catch(() => null);
        if (r) return { id, title: r.title, approved: !p.manifest.fixture, sentences: (await p.db.getAllAsync<{ text: string }>("SELECT text FROM sentence WHERE passage_id = ? ORDER BY ord", [id])).map((x) => x.text) };
      }
      return null;
    },
    exercise: async (id) => { const e = await findExercise(id); if (!e) return null; const c = await getConcept(e.conceptId); return { exercise: e.exercise, approved: c?.reviewStatus === "approved" && !c.fixture }; },
    unit: async (id) => { const u = await getUnit(id); return u && { id: u.id, title: u.title, objectives: u.objectives, approved: u.reviewStatus === "approved" && !u.fixture, activities: u.lessons.flatMap((l) => l.activities).map((a) => ({ id: a.id, kind: a.kind, title: a.titleVi })) }; },
  };
}
let store: Promise<AiStore> | null = null;
export const openAiStore = (): Promise<AiStore> => (store ??= (async () => { const db = await SQLite.openDatabaseAsync("ai.sqlite", { useNewConnection: true }); await db.execAsync(AI_DB_SQL); return sqliteAiStore(db); })().catch((e) => { store = null; throw e; }));
/** Exactly the selected provider. An unusable choice stays unusable and says why; nothing else is tried. */
export function providerFor(p: AiPrefs, models: InstalledModel[]): AiProvider {
  if (!p.enabled) return disabledProvider;
  if (p.provider === "mock") return mockProvider();
  if (p.provider === "device") { const m = models.find((x) => modelKey(x.manifest) === p.deviceModel); return deviceProvider(DEVICE_RUNTIME, m ? { key: modelKey(m.manifest), path: m.path, contextTokens: m.manifest.contextTokens, runtime: m.manifest.runtime.name } : null); }
  if (p.provider === "local-server") return localServerProvider(p.server.baseUrl, { model: p.server.model, fetch: fetch as any });
  return disabledProvider; // "cloud" has a tested adapter (providers.ts) but no way to configure it in the app yet
}
