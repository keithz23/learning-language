// The reading library: built-in (pack) passages and the user's imported texts, with progress, bookmarks and filters.
// Pure logic; the database parts are in readingState.ts. Language is always explicit: progress never crosses languages.
import type { Lang } from "./reader.ts";
import { passageLevelText, readingTimeText, lengthText, type PackPassage } from "./readingPack.ts";
import type { ReaderText } from "./reader.ts";

export type ReadState = { position: number; total: number; bookmarked: boolean; completedAt: string | null; lastReadAt: string | null; secondsRead: number };
export const EMPTY_STATE: ReadState = { position: 0, total: 0, bookmarked: false, completedAt: null, lastReadAt: null, secondsRead: 0 };

export type LibraryItem = {
  kind: "pack" | "text"; id: string; lang: Lang; title: string; subtitle: string | null;
  topic: string | null; topicTitle: string | null; level: string | null; levelCurated: boolean;
  lengthText: string | null; timeText: string | null; createdAt: string | null; state: ReadState;
  packId?: string; // which installed reading pack holds a built-in passage
  unreviewed: boolean; // a draft no person has reviewed yet (shown in both the reading and the listening library)
  spokenMinutes: number | null; // estimated spoken length at normal speed
};

const WPM_EN = 140, CPM_ZH = 260; // spoken words per minute / characters per minute at 1x: a planning estimate, not a measurement
/** Spoken length estimate in whole minutes (at least 1). Null if the size is unknown. */
export function spokenMinutes(lang: Lang, units: number, unitKind: "word" | "char"): number | null {
  if (!(units > 0)) return null;
  const words = lang === "en" && unitKind === "char" ? units / 5.5 : units;
  return Math.max(1, Math.round(lang === "en" ? words / WPM_EN : units / CPM_ZH));
}
export const spokenTimeText = (m: number | null): string | null => (m === null ? null : `about ${m} min spoken`);
export type Status = "new" | "inProgress" | "done";

export const statusOf = (s: ReadState): Status => (s.completedAt ? "done" : s.position > 0 ? "inProgress" : "new");
/** 0..1. A completed item is 1; an unstarted one 0; never over 1 even if the text shrank. */
export const progressOf = (s: ReadState): number => (s.completedAt ? 1 : s.total > 0 ? Math.min(1, s.position / s.total) : 0);

export function fromPassage(p: PackPassage, state: ReadState = EMPTY_STATE): LibraryItem {
  return { kind: "pack", id: p.id, lang: p.lang, title: p.title, subtitle: p.titleAlt ?? p.summary, topic: p.topicSlug, topicTitle: p.topicTitle,
    level: passageLevelText(p), levelCurated: p.curated, lengthText: lengthText(p), timeText: readingTimeText(p.estMinutes), createdAt: null, state, packId: p.packId,
    unreviewed: p.reviewedBy.startsWith("UNREVIEWED"), spokenMinutes: spokenMinutes(p.lang, p.unitCount, p.unitKind) };
}
export function fromText(t: Pick<ReaderText, "id" | "language_code" | "title" | "created_at_utc">, chars: number, state: ReadState = EMPTY_STATE): LibraryItem {
  return { kind: "text", id: t.id, lang: t.language_code, title: t.title, subtitle: null, topic: null, topicTitle: null, level: null, levelCurated: false,
    lengthText: `${chars.toLocaleString("en-US")} characters`, timeText: null, createdAt: t.created_at_utc, state,
    unreviewed: false, spokenMinutes: spokenMinutes(t.language_code, chars, "char") };
}

export type Filter = { scope: "all" | "builtin" | "mine" | "saved"; topic: string | null; level: string | null; status: Status | "any" };
export const NO_FILTER: Filter = { scope: "all", topic: null, level: null, status: "any" };

export function applyFilter(items: LibraryItem[], f: Filter): LibraryItem[] {
  return items.filter((i) =>
    (f.scope === "all" || (f.scope === "builtin" && i.kind === "pack") || (f.scope === "mine" && i.kind === "text") || (f.scope === "saved" && i.state.bookmarked)) &&
    (!f.topic || i.topic === f.topic) && (!f.level || i.level === f.level) && (f.status === "any" || statusOf(i.state) === f.status));
}
/** Topics and level labels present in these items (for the filter chips), sorted by title. */
export function facets(items: LibraryItem[]): { topics: { slug: string; title: string }[]; levels: string[] } {
  const topics = new Map<string, string>(), levels = new Set<string>();
  for (const i of items) {
    if (i.topic) topics.set(i.topic, i.topicTitle ?? i.topic);
    if (i.level) levels.add(i.level);
  }
  return { topics: [...topics].map(([slug, title]) => ({ slug, title })).sort((a, b) => a.title.localeCompare(b.title)), levels: [...levels].sort() };
}
/** The item to offer under "Continue reading": the most recently read item that was started and not finished. */
export function continueReading(items: LibraryItem[]): LibraryItem | null {
  const open = items.filter((i) => statusOf(i.state) === "inProgress" && i.state.lastReadAt);
  open.sort((a, b) => b.state.lastReadAt!.localeCompare(a.state.lastReadAt!));
  return open[0] ?? null;
}
/** Most recently read items (started or finished), newest first. */
export function recentlyRead(items: LibraryItem[], n = 5): LibraryItem[] {
  return items.filter((i) => i.state.lastReadAt).sort((a, b) => b.state.lastReadAt!.localeCompare(a.state.lastReadAt!)).slice(0, n);
}
/** Default order: built-in first by title, then the user's texts, newest first. */
export function sortLibrary(items: LibraryItem[]): LibraryItem[] {
  return [...items].sort((a, b) => (a.kind === b.kind ? (a.kind === "text" ? (b.createdAt ?? "").localeCompare(a.createdAt ?? "") : a.title.localeCompare(b.title)) : a.kind === "pack" ? -1 : 1));
}

// ---- reading position (units are sentences for built-in passages, paragraphs for imported texts)
/** Index of the paragraph that contains unit `position` (0 when unknown or past the end: start again rather than land on nothing). */
export function resumeParagraph(starts: number[], position: number, total: number): number {
  if (position <= 0 || position >= total || !starts.length) return 0;
  let idx = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= position) idx = i;
  return idx;
}
/** Unit position to save from what is on screen: the first unit of the top paragraph, or `total` once the last paragraph is visible. */
export function positionToSave(starts: number[], topIndex: number, lastVisibleIndex: number, total: number): number {
  if (!starts.length) return 0;
  if (lastVisibleIndex >= starts.length - 1) return total;
  return starts[Math.max(0, Math.min(topIndex, starts.length - 1))];
}
