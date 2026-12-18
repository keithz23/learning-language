import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { SQLiteDatabase } from "expo-sqlite";
import { ActivePack, ensurePacksDir, getActivePack, removeAllPacks, sweepTemp } from "./packs";
import { Settings } from "./logic";
import { openContent } from './openContent';
import { loadSettings, openUserDb, saveSettings } from "./userDb";

type State =
  | { status: "loading" }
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

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [settings, setSettings] = useState<Settings | null>(null);
  const reload = useCallback(async () => {
    try {
      ensurePacksDir();
      sweepTemp();
      const user = await openUserDb();
      setSettings(await loadSettings(user));
      const pack = getActivePack();
      if (!pack) return setState({ status: "needs-import", user });
      const content = await openContent(pack);
      setState({ status: "ready", pack, content, user });
    } catch (e: any) {
      setState({ status: "error", message: String(e?.message ?? e) });
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      if (state.status === "loading" || state.status === "error") return;
      await saveSettings(state.user, patch);
      setSettings((s) => (s ? { ...s, ...patch } : s));
    },
    [state],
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
