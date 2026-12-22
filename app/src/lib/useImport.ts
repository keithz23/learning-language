import { useState } from "react";
import { pickPackFiles, clearPackPick } from "./packPick";
import { useApp } from "./AppContext";
import { importPack, ImportTimings, Progress } from "./packs";

export function progressLabel(p: Progress | null): string | null {
  if (!p) return null;
  if (p.phase === "hash" && p.total)
    return `Verifying… ${Math.round(((p.done ?? 0) / p.total) * 100)}%`;
  return {
    copy: "Copying…",
    hash: "Verifying…",
    check: "Checking database…",
    activate: "Activating…",
  }[p.phase];
}

/** Shared by onboarding, Settings and the import screen. Same verified flow as Phase 1. */
export function useImport() {
  const { reload } = useApp();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportTimings | null>(null);
  async function pick() {
    setError(null);
    setDone(null);
    try {
      setBusy(true);
      const { files } = await pickPackFiles();
      if (!files.length) { setError("No file was selected. Long-press manifest.json, tap the other file too, then press Select."); return; }
      const res = await importPack(files, setProgress);
      setDone(res.timings);
      await reload();
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
      setProgress(null);
      clearPackPick();
    }
  }
  return { busy, label: progressLabel(progress), error, done, pick };
}
