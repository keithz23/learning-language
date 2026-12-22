import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SQLiteDatabase } from "expo-sqlite";
import { ActivePack, ensureBundledPack, ensurePacksDir, getActivePack, Progress, removeAllPacks, sweepTemp } from "./packs";
import { LangPrefs, Mode, Settings } from "./logic";
import { openContent } from './openContent';
import { installPreviewBundle } from "./packBundles";
import { installBundledReadingPacks, loadReadingPacks, OpenReadingPack, ReadingPackIssue } from "./readingPacks";
import { installBundledLearningPacks, LearningPackIssue, loadLearningPacks, OpenLearningPack } from "./learningPacks";
import { loadSettings, openUserDb, saveEnglishLevel, saveLangPrefs, saveSettings } from "./userDb";

type State =
  | { status: "loading" }
  | { status: "initializing"; progress: Progress | null; user: SQLiteDatabase }
  | { status: "needs-import"; user: SQLiteDatabase }
  | {
      status: "ready";
      pack: ActivePack;
      content: SQLiteDatabase;
      user: SQLiteDatabase;
      learning: OpenLearningPack[]; // approved learning packs matching this dictionary (usually none yet)
      learningIssues: LearningPackIssue[];
      reading: OpenReadingPack[]; // approved reading packs matching this dictionary (usually none yet)
      readingIssues: ReadingPackIssue[];
    }
  | { status: "error"; message: string };

const Ctx = createContext<{
  state: State;
  settings: Settings | null;
  reload: () => Promise<void>;
  updateSettings: (patch: Partial<Omit<Settings, "langPrefs" | "levelEn">>) => Promise<void>;
  updateLangPrefs: (lang: Mode, patch: Partial<LangPrefs>) => Promise<void>;
  setEnglishLevel: (level: string) => Promise<void>;
  removeDictionary: () => Promise<void>;
}>({
  state: { status: "loading" },
  settings: null,
  reload: async () => {},
  updateSettings: async () => {},
  updateLangPrefs: async () => {},
  setEnglishLevel: async () => {},
  removeDictionary: async () => {},
});
export const useApp = () => useContext(Ctx);

let reloadChain: Promise<void> = Promise.resolve();

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [settings, setSettings] = useState<Settings | null>(null);
  const wasReadyRef = useRef(false);
  const learningRef = useRef<OpenLearningPack[]>([]);
  const readingRef = useRef<OpenReadingPack[]>([]);
  const userRef = useRef<SQLiteDatabase | null>(null); // settings only need the user database, whatever the dictionary state is
  const reload = useCallback(async () => {
    // Loads run one after another across the app: a second, concurrent one would race the first on the dictionary files.
    const run = reloadChain.then(doReload, doReload);
    reloadChain = run.catch(() => {});
    return run;
    async function doReload() {
    try {
      ensurePacksDir();
      sweepTemp();
      const user = await openUserDb();
      userRef.current = user;
      setSettings(await loadSettings(user));
      let pack = getActivePack();
      try {
        // First launch or app update: install the dictionary bundled inside the app (no network, no user action).
        // Only the very first load shows the setup screen. A reload while the app is already usable (after a pack import or removal) must keep the
        // navigator mounted: swapping it for the setup screen threw the user back to Home and wiped the "Installed ..." message of the screen they were on.
        const warm = wasReadyRef.current;
        if (!warm) setState({ status: "initializing", progress: null, user });
        pack = await ensureBundledPack((progress) => { if (!warm) setState({ status: "initializing", progress, user }); });
      } catch (e: any) {
        if (!pack) return setState({ status: "error", message: `Dictionary setup failed: ${String(e?.message ?? e)}` });
      }
      if (!pack) { wasReadyRef.current = false; return setState({ status: "needs-import", user }); }
      const content = await openContent(pack);
      for (const old of learningRef.current) await old.db.closeAsync().catch(() => {});
      let learning: OpenLearningPack[] = [], learningIssues: LearningPackIssue[] = [];
      try {
        const bundledIssues = await installBundledLearningPacks(pack);
        ({ packs: learning, issues: learningIssues } = await loadLearningPacks(pack));
        learningIssues = [...bundledIssues, ...learningIssues];
      }
      catch (e: any) { learningIssues = [{ where: "learning-packs", message: String(e?.message ?? e) }]; } // never blocks the dictionary
      learningRef.current = learning;
      for (const old of readingRef.current) await old.db.closeAsync().catch(() => {});
      let reading: OpenReadingPack[] = [], readingIssues: ReadingPackIssue[] = [];
      try {
        const bundledIssues = [...(await installPreviewBundle(pack)), ...(await installBundledReadingPacks(pack))];
        ({ packs: reading, issues: readingIssues } = await loadReadingPacks(pack));
        readingIssues = [...bundledIssues, ...readingIssues];
      }
      catch (e: any) { readingIssues = [{ where: "reading-packs", message: String(e?.message ?? e) }]; } // never blocks the dictionary
      readingRef.current = reading;
      setState({ status: "ready", pack, content, user, learning, learningIssues, reading, readingIssues });
      wasReadyRef.current = true;
    } catch (e: any) {
      wasReadyRef.current = false;
      setState({ status: "error", message: String(e?.message ?? e) });
    }
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const updateSettings = useCallback(
    async (patch: Partial<Omit<Settings, "langPrefs" | "levelEn">>) => {
      const user = userRef.current;
      if (!user) throw new Error("The app is still starting; try again in a moment.");
      await saveSettings(user, patch);
      setSettings((s) => (s ? { ...s, ...patch } : s));
    },
    [],
  );
  const updateLangPrefs = useCallback(async (lang: Mode, patch: Partial<LangPrefs>) => {
    const user = userRef.current;
    if (!user) throw new Error("The app is still starting; try again in a moment.");
    await saveLangPrefs(user, lang, patch);
    setSettings((s) => (s ? { ...s, langPrefs: { ...s.langPrefs, [lang]: { ...s.langPrefs[lang], ...patch } } } : s));
  }, []);
  const setEnglishLevel = useCallback(async (level: string) => {
    const user = userRef.current;
    if (!user) throw new Error("The app is still starting; try again in a moment.");
    await saveEnglishLevel(user, level);
    setSettings((s) => (s ? { ...s, levelEn: level } : s));
  }, []);
  const removeDictionary = useCallback(async () => {
    if (state.status === "ready") await state.content.closeAsync();
    removeAllPacks();
    wasReadyRef.current = false;
    await reload();
  }, [state, reload]);
  const value = useMemo(
    () => ({ state, settings, reload, updateSettings, updateLangPrefs, setEnglishLevel, removeDictionary }),
    [state, settings, reload, updateSettings, updateLangPrefs, setEnglishLevel, removeDictionary],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
