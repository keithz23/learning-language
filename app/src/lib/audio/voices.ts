// Choosing a platform TTS voice for a language. Pure functions over what the platform reports.
// Rules: English prefers en-US then en-GB (any other English voice is used only if neither exists, and is labelled). Traditional Chinese
// uses zh-TW ONLY: a zh-CN, zh-HK, Hans or Cantonese voice is never substituted, because the pronunciation and vocabulary differ.
// "Offline" is stated only as far as the platform says it (isNetworkConnectionRequired / notInstalled); the app never infers it.
import type { Lang, VoiceInfo } from "./types.ts";

export const PREFERRED: Record<Lang, string[]> = { en: ["en-US", "en-GB"], zh: ["zh-TW"] };
/** The locale tag handed to TextToSpeech when no named voice is chosen. */
export const DEFAULT_TAG: Record<Lang, string> = { en: "en-US", zh: "zh-TW" };

export type Offline = "reported-offline" | "network-required" | "not-installed";
export type VoiceChoice = {
  voice: VoiceInfo | null;
  localeUsed: string | null; // normalised: en-US, en-GB, en-XX or zh-TW
  offline: Offline | null;
  preferred: boolean; // false when an English voice other than en-US/en-GB was the only choice
  ignoredOtherChinese: number; // zh voices that exist but are not zh-TW and were therefore not used
  candidates: VoiceInfo[]; // every usable voice, best first (for a picker)
};

/** Normalise a platform locale tag to a language and a region/script view. Handles Android's "zh_TW", "cmn-TW", "zh-Hant-TW" forms. */
export function parseLocale(tag: string): { lang: string; region: string; script: string } {
  const p = tag.replace(/_/g, "-").split("-");
  let lang = p[0].toLowerCase();
  if (lang === "cmn") lang = "zh"; // Mandarin as the engine names it; Cantonese ("yue") stays distinct
  let script = "", region = "";
  for (const x of p.slice(1)) {
    if (/^[A-Za-z]{4}$/.test(x)) script = x[0].toUpperCase() + x.slice(1).toLowerCase();
    else if (/^([A-Za-z]{2}|\d{3})$/.test(x) && !region) region = x.toUpperCase();
  }
  return { lang, region, script };
}

/** The locale a voice serves for a language, or null when it must not be used for it. */
export function usableLocale(v: VoiceInfo, lang: Lang): string | null {
  const l = parseLocale(v.locale);
  if (lang === "en") return l.lang === "en" ? `en-${l.region || "XX"}` : null;
  if (l.lang !== "zh") return null;
  if (l.region !== "TW" || l.script === "Hans") return null;
  return "zh-TW";
}

const rank = (v: VoiceInfo, lang: Lang, loc: string): number => {
  const pref = PREFERRED[lang].indexOf(loc);
  const installed = v.notInstalled ? 0 : 1, offline = !v.networkRequired ? 1 : 0;
  return installed * 1_000_000 + offline * 100_000 + (pref >= 0 ? (PREFERRED[lang].length - pref) * 10_000 : 0) + v.quality;
};

export function chooseVoice(voices: VoiceInfo[], lang: Lang, wanted?: string | null): VoiceChoice {
  const usable = voices.flatMap((v) => { const loc = usableLocale(v, lang); return loc ? [{ v, loc }] : []; });
  const ignored = lang === "zh" ? voices.filter((v) => ["zh", "yue"].includes(parseLocale(v.locale).lang) && usableLocale(v, "zh") === null).length : 0;
  usable.sort((a, b) => rank(b.v, lang, b.loc) - rank(a.v, lang, a.loc) || a.v.name.localeCompare(b.v.name));
  const candidates = usable.map((x) => x.v);
  const pick = (wanted ? usable.find((x) => x.v.name === wanted) : undefined) ?? usable[0];
  if (!pick) return { voice: null, localeUsed: null, offline: null, preferred: false, ignoredOtherChinese: ignored, candidates };
  const offline: Offline = pick.v.notInstalled ? "not-installed" : pick.v.networkRequired ? "network-required" : "reported-offline";
  return { voice: pick.v, localeUsed: pick.loc, offline, preferred: PREFERRED[lang].includes(pick.loc), ignoredOtherChinese: ignored, candidates };
}

/** Plain-language status for the screen. Never says "offline" unless the platform reported it for this voice. */
export function voiceStatusText(c: VoiceChoice, lang: Lang, languageStatus?: number): string {
  const name = lang === "en" ? "English" : "Traditional Chinese (Taiwan)";
  if (!c.voice) {
    const byLang = languageStatus !== undefined && languageStatus >= 0;
    if (byLang) return `The speech engine can speak ${name} but did not list a named voice, so whether it works offline is not known.`;
    const extra = c.ignoredOtherChinese ? ` ${c.ignoredOtherChinese} other Chinese voice(s) exist but are not Taiwan Mandarin, so they are not used.` : "";
    return `No ${name} voice is installed.${extra} Install one in Android Settings > System > Languages > Text-to-speech output, then return here.`;
  }
  const where = c.offline === "reported-offline" ? "reported by the system as working offline" : c.offline === "network-required" ? "needs a network connection (will not work offline)" : "listed but not downloaded yet";
  const other = c.preferred ? "" : " (not en-US/en-GB)";
  return `${c.voice.name} · ${c.localeUsed}${other} · ${where}.`;
}

export const canSpeakOffline = (c: VoiceChoice): boolean => c.offline === "reported-offline";
