import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/AppContext";
import { Lang } from "@/lib/reader";
import { Kind, getState, recordReadingSession, savePosition, setBookmark } from "@/lib/readingState";
import { positionToSave, resumeParagraph } from "@/lib/library";

/** Reading position, bookmark and time-on-page for one text. `starts` = first unit of each paragraph, `total` = number of units. */
export function useProgress(kind: Kind, id: string | undefined, lang: Lang | undefined, starts: number[], total: number) {
  const { state } = useApp();
  const [startAt, setStartAt] = useState<number | null>(null);
  const [bookmarked, setBookmarked] = useState(false);
  const opened = useRef(new Date());
  const ready = state.status === "ready" && id && lang && starts.length > 0;
  useEffect(() => {
    if (!ready || state.status !== "ready") return;
    void getState(state.user, kind, id!).then((st) => { setBookmarked(st.bookmarked); setStartAt(resumeParagraph(starts, st.position, total)); });
  }, [ready, state, kind, id, starts, total]);
  useEffect(() => () => {
    if (state.status === "ready" && id && lang) void recordReadingSession(state.user, kind, id, lang, opened.current, (Date.now() - opened.current.getTime()) / 1000);
  }, [state, kind, id, lang]);
  // FlatList refuses a changed onViewableItemsChanged, so the callback is stable and always calls the latest handler.
  const latest = useRef<(v: { viewableItems: { index: number | null }[] }) => void>(() => {});
  latest.current = ({ viewableItems }) => {
    if (!ready || state.status !== "ready" || !viewableItems.length) return;
    const idx = viewableItems.map((v) => v.index ?? 0);
    void savePosition(state.user, kind, id!, lang!, positionToSave(starts, Math.min(...idx), Math.max(...idx), total), total);
  };
  const onViewable = useRef((info: { viewableItems: { index: number | null }[] }) => latest.current(info)).current;
  const toggleBookmark = useCallback(() => {
    if (state.status !== "ready" || !id || !lang) return;
    const on = !bookmarked;
    setBookmarked(on);
    void setBookmark(state.user, kind, id, lang, on);
  }, [state, kind, id, lang, bookmarked]);
  return { startAt, bookmarked, toggleBookmark, onViewable };
}
