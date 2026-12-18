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
import { Settings } from "./logic";
import { openContent } from './openContent';
import { loadSettings, openUserDb, saveSettings } from "./userDb";

type State =
  | { status: "loading" }
  | { status: "initializing"; progress: Progress | null; user: SQLiteDatabase }
  | { status: "needs-import"; user: SQLiteDatabase }
  | {
      status: "ready";
      pack: ActivePack;
      content: SQLiteDatabase;
      user: SQLiteDatabase;
    }
  | { status: "error"; message: string };

const Ctx = createContext<{
  state: State;
  settings: Settings | null;
  reload: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  removeDictionary: () => Promise<void>;
}>({
  state: { status: "loading" },
  settings: null,
  reload: async () => {},
  updateSettings: async () => {},
  removeDictionary: async () => {},
});
export const useApp = () => useContext(Ctx);

let reloadChain: Promise<void> = Promise.resolve();

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [settings, setSettings] = useState<Settings | null>(null);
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
        setState({ status: "initializing", progress: null, user });
        pack = await ensureBundledPack((progress) => setState({ status: "initializing", progress, user }));
      } catch (e: any) {
        if (!pack) return setState({ status: "error", message: `Dictionary setup failed: ${String(e?.message ?? e)}` });
      }
      if (!pack) return setState({ status: "needs-import", user });
      const content = await openContent(pack);
      setState({ status: "ready", pack, content, user });
    } catch (e: any) {
      setState({ status: "error", message: String(e?.message ?? e) });
    }
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const user = userRef.current;
      if (!user) throw new Error("The app is still starting; try again in a moment.");
      await saveSettings(user, patch);
      setSettings((s) => (s ? { ...s, ...patch } : s));
    },
    [],
  );
  const removeDictionary = useCallback(async () => {
    if (state.status === "ready") await state.content.closeAsync();
    removeAllPacks();
    await reload();
  }, [state, reload]);
  const value = useMemo(
    () => ({ state, settings, reload, updateSettings, removeDictionary }),
    [state, settings, reload, updateSettings, removeDictionary],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
