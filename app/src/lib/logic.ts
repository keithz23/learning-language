// Pure helpers (no React Native imports) so they can be unit-tested with node.

export type Manifest = {
  packId: string;
  packVersion: string;
  profile: string;
  fixture: boolean;
  schemaVersion: number;
  file: { path: string; bytes: number; sha256: string };
};

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const isSafeName = (s: unknown): s is string =>
  typeof s === "string" && SAFE_NAME.test(s) && !s.includes("..");

export class PackImportError extends Error {}

/** Validate a manifest.json produced by `etl.pack` for a device-profile pack. Throws PackImportError. */
export function parseManifest(text: string): Manifest {
  let m: any;
  try {
    m = JSON.parse(text);
  } catch {
    throw new PackImportError("manifest.json is not valid JSON");
  }
  if (!m || typeof m !== "object")
    throw new PackImportError("manifest.json is not an object");
  if (m.formatVersion !== 1)
    throw new PackImportError("unsupported manifest formatVersion");
  if (!isSafeName(m.packId) || !isSafeName(m.packVersion))
    throw new PackImportError("unsafe packId/packVersion");
  if (m.profile !== "device")
    throw new PackImportError("only device-profile packs can be imported");
  if (m.fixture !== false)
    throw new PackImportError("fixture packs cannot be imported");
  if (typeof m.schemaVersion !== "number")
    throw new PackImportError("missing schemaVersion");
  const arts = m.artifacts;
  if (!Array.isArray(arts) || arts.length !== 1)
    throw new PackImportError("manifest must list exactly one artifact");
  const a = arts[0];
  if (a?.path !== "content.sqlite")
    throw new PackImportError("artifact must be content.sqlite");
  if (!Number.isSafeInteger(a.bytes) || a.bytes <= 0)
    throw new PackImportError("bad artifact size");
  if (typeof a.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(a.sha256))
    throw new PackImportError("bad artifact sha256");
  return {
    packId: m.packId,
    packVersion: m.packVersion,
    profile: m.profile,
    fixture: false,
    schemaVersion: m.schemaVersion,
    file: { path: a.path, bytes: a.bytes, sha256: a.sha256 },
  };
}

export type ParsedQuery = {
  raw: string;
  key: string;
  pinyinCandidates: string[];
};

/** NFC (never NFKC), trim, collapse spaces; the English key is the lower-cased form (pack uses casefold). */
export function parseQuery(input: string): ParsedQuery {
  const raw = input
    .normalize("NFC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const key = raw.toLowerCase();
  const pinyin = /^[A-Za-z:]+[1-5](\s*[A-Za-z:]+[1-5]?)*$/.test(raw);
  const cands: string[] = [];
  if (pinyin) {
    const spaced = raw
      .replace(/([1-5])(?=[A-Za-z])/g, "$1 ") // ping2guo3 -> ping2 guo3
      .replace(/\s+/g, " ");
    for (const v of [
      spaced,
      spaced.toLowerCase(),
      spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase(),
    ]) {
      if (!cands.includes(v)) cands.push(v);
    }
  }
  return { raw, key, pinyinCandidates: cands };
}

export const uuid4 = (rand: () => number = Math.random): string =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(rand() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });

export const MAX_REDIRECT_HOPS = 10;

// ---- app settings (stored as key/value text in user.sqlite `setting`) ----
export type ThemePref = "system" | "light" | "dark";
export type Mode = "en" | "zh";
export type LangPrefs = { dailyGoal: number; newPerDay: number };
export const EN_LEVEL_LABELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type Settings = {
  theme: ThemePref;
  mode: Mode;
  dailyGoal: number; // reviews per day (default for a language without its own value)
  newPerDay: number; // new cards per day (same)
  onboarded: boolean;
  langPrefs: Record<Mode, LangPrefs>; // independent per language; falls back to the two defaults above
  levelEn: string; // chosen English level (CEFR-J label). Chinese has no level data, so no Chinese level exists.
};
export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  mode: "zh",
  dailyGoal: 20,
  newPerDay: 5,
  onboarded: false,
  langPrefs: { en: { dailyGoal: 20, newPerDay: 5 }, zh: { dailyGoal: 20, newPerDay: 5 } },
  levelEn: "A1",
};
export const prefsFor = (s: Settings, lang: Mode): LangPrefs => s.langPrefs[lang];
/** Setting keys for one language's preferences, e.g. dailyGoal_en. */
export const langKey = (base: "dailyGoal" | "newPerDay", lang: Mode) => `${base}_${lang}`;
const clampInt = (v: string | undefined, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return v !== undefined && Number.isInteger(n) && n >= lo && n <= hi ? n : d;
};
/** Tolerant parse: unknown or invalid stored values fall back to defaults. */
export function parseSettings(kv: Record<string, string>): Settings {
  const D = DEFAULT_SETTINGS;
  const dailyGoal = clampInt(kv.dailyGoal, 5, 200, D.dailyGoal);
  const newPerDay = clampInt(kv.newPerDay, 0, 50, D.newPerDay);
  const prefs = (lang: Mode): LangPrefs => ({
    dailyGoal: clampInt(kv[langKey("dailyGoal", lang)], 5, 200, dailyGoal),
    newPerDay: clampInt(kv[langKey("newPerDay", lang)], 0, 50, newPerDay),
  });
  return {
    theme: (["system", "light", "dark"] as const).includes(kv.theme as ThemePref) ? (kv.theme as ThemePref) : D.theme,
    mode: kv.mode === "en" || kv.mode === "zh" ? kv.mode : D.mode,
    dailyGoal,
    newPerDay,
    onboarded: kv.onboarded === "1",
    langPrefs: { en: prefs("en"), zh: prefs("zh") },
    levelEn: (EN_LEVEL_LABELS as readonly string[]).includes(kv.level_en) ? kv.level_en : D.levelEn,
  };
}
export const serializeSetting = (v: string | number | boolean): string =>
  typeof v === "boolean" ? (v ? "1" : "0") : String(v);

/** Short interval label for rating buttons ("<1 min", "10 min", "3 d"). */
export function formatInterval(ms: number): string {
  const min = ms / 60000;
  if (min < 1) return "<1 min";
  if (min < 60) return `${Math.round(min)} min`;
  const h = min / 60;
  if (h < 24) return `${Math.round(h)} h`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)} d`;
  if (d < 365) return `${Math.round(d / 30)} mo`;
  return `${Math.round((d / 365) * 10) / 10} y`;
}
/** Start of the local calendar day containing `now`, as a Date (used as the daily-goal boundary). */
export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

const dayKey = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
/** Consecutive local calendar days with at least one review, ending today. If nothing is reviewed yet today, yesterday's streak is still alive. */
export function computeStreak(times: Date[], now: Date): number {
  const days = new Set(times.map(dayKey));
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!days.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(cursor))) {
    n++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}

/**
 * Old versions of a pack that may be deleted after `keep` was installed. Never the version the pointer actually names,
 * and nothing at all unless the pointer already names `keep`: deleting while the pointer still names an older version
 * leaves a dangling pointer and an empty dictionary (seen on a real S6 -> 7.1 upgrade).
 */
export function staleVersionsToDelete(dirNames: string[], keep: string, active: { packVersion: string } | null): string[] {
  if (!active || active.packVersion !== keep) return [];
  return dirNames.filter((n) => n !== keep);
}

/** Should the bundled pack be installed over what is active? Only when nothing is active, or the active pack is an older version of the same bundled pack. Never over a different pack the user imported. */
export function shouldInstallBundled(active: { packId: string; packVersion: string } | null, bundled: { packId: string; packVersion: string } | null): boolean {
  if (!bundled) return false;
  if (!active) return true;
  return active.packId === bundled.packId && active.packVersion < bundled.packVersion;
}
