import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { SQLiteDatabase } from "expo-sqlite";
import { ActivePack, ensurePacksDir, getActivePack, sweepTemp } from "./packs";
import { openContent } from './openContent';
import { openUserDb } from "./userDb";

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

const Ctx = createContext<{ state: State; reload: () => Promise<void> }>({
  state: { status: "loading" },
  reload: async () => {},
});
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const reload = useCallback(async () => {
    try {
      ensurePacksDir();
      sweepTemp();
      const user = await openUserDb();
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
  const value = useMemo(() => ({ state, reload }), [state, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
