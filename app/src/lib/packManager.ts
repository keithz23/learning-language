// Content pack management (pure): one list of every installed pack kind with type, version, languages, coverage, storage, preview/production status and
// dependencies, plus what removing a pack affects. Platform listing is in packList.ts. Learning history (user.sqlite) is never part of a pack and never touched.
export type PackKind = "reading" | "audio" | "grammar" | "curriculum";
export const KIND_TEXT: Record<PackKind, string> = { reading: "Reading", audio: "Audio", grammar: "Grammar", curriculum: "Curriculum" };
export type PackRow = {
  kind: PackKind; packId: string; version: string; languages: string[]; fixture: boolean; bytes: number; coverage: string;
  needs: Array<{ kind: PackKind | "dictionary"; packId: string }>; // packs this one references (not installed ones are reported, never blocking)
};
export const formatBytes = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
export const statusText = (r: Pick<PackRow, "fixture">): string => (r.fixture ? "PREVIEW (unreviewed, for testing only)" : "Production (reviewed)");
const key = (r: Pick<PackRow, "kind" | "packId">) => `${r.kind}:${r.packId}`;
export function sortRows(rows: PackRow[]): PackRow[] {
  const order: PackKind[] = ["curriculum", "grammar", "reading", "audio"];
  return [...rows].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.packId < b.packId ? -1 : a.packId > b.packId ? 1 : a.version < b.version ? 1 : -1));
}
/** Requirements of a pack that no installed pack satisfies, shown as "Needs …" (content still opens; the parts that point at it are marked unavailable). */
export function missingNeeds(r: PackRow, all: PackRow[]): string[] {
  const have = new Set(all.map(key));
  return r.needs.filter((n) => n.kind !== "dictionary" && !have.has(`${n.kind}:${n.packId}`)).map((n) => `${KIND_TEXT[n.kind as PackKind]} pack ${n.packId}`);
}
/** Other installed packs that point at this one: removing it makes parts of them unavailable (their own data and your history stay). */
export const dependents = (r: PackRow, all: PackRow[]): PackRow[] => all.filter((x) => x !== r && x.needs.some((n) => n.kind === r.kind && n.packId === r.packId));
/** Older installed versions of the same pack, for "remove old versions" after an update. */
export const olderVersions = (r: PackRow, all: PackRow[]): PackRow[] => all.filter((x) => x.kind === r.kind && x.packId === r.packId && x.version < r.version);
export function removalWarning(r: PackRow, all: PackRow[]): string {
  const deps = dependents(r, all).filter((d) => !all.some((o) => o !== r && o.kind === r.kind && o.packId === r.packId && d.needs.some((n) => n.packId === r.packId))); // another version still satisfies them
  const base = "Your saved words, progress, mistakes and review history are kept; only this content file is deleted.";
  return deps.length ? `${base} ${deps.map((d) => `${KIND_TEXT[d.kind]} pack ${d.packId}`).join(", ")} refer${deps.length === 1 ? "s" : ""} to it, so those parts will show as unavailable until you install it again.` : base;
}
/** Detect which kind an import is from the picked manifest.json text. Throws a readable error for anything else. */
export function detectKind(manifestText: string): PackKind {
  let m: any;
  try { m = JSON.parse(manifestText); } catch { throw new Error("manifest.json is not valid JSON."); }
  const k = m?.packKind;
  if (k === "reading" || k === "audio" || k === "grammar" || k === "curriculum") return k;
  throw new Error("This is not a reading, audio, grammar or curriculum pack. Dictionary and flashcard packs are imported from the Library tab.");
}
export const dbFileFor = (k: PackKind): string => `${k}.sqlite`;
