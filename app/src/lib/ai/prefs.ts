// AI preferences. Default: everything off. Stored as one row in the existing `setting` table (no new table, no migration). API keys are never stored: see providers.ts.
import type { SQLiteDatabase } from "expo-sqlite";
import type { ProviderId } from "./types.ts";
import { cloudUrl, lanUrl } from "./urls.ts";

export type AiPrefs = {
  enabled: boolean;
  provider: ProviderId;
  /** While true, a provider that sends data off this phone is refused, whatever `provider` says. */
  localOnly: boolean;
  server: { baseUrl: string; model: string };
  /** The exact server address the learner agreed to send data to. Changing the address withdraws the agreement. */
  consentUrl: string | null;
  deviceModel: string | null; // "<modelId>/<version>"
  includeDrafts: boolean; // let unreviewed drafts be used as reference material (always labelled)
  timeoutSec: number; maxContextChars: number; maxOutputTokens: number;
  dailyLimit: number; // requests per local day that reach a provider; cached answers are free. 0 = no limit
  keepHistory: boolean; // cache answers on this phone
};
export const DEFAULT_AI_PREFS: AiPrefs = {
  enabled: false, provider: "disabled", localOnly: true, server: { baseUrl: "", model: "" }, consentUrl: null, deviceModel: null, includeDrafts: false,
  timeoutSec: 60, maxContextChars: 6000, maxOutputTokens: 600, dailyLimit: 50, keepHistory: true,
};
const KEY = "ai_prefs";
const IDS: readonly ProviderId[] = ["disabled", "mock", "device", "local-server", "cloud"];
const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Anything unreadable or unknown falls back to the safe default, never to "on". */
export function parseAiPrefs(raw: string | null | undefined): AiPrefs {
  let v: any;
  try { v = raw ? JSON.parse(raw) : {}; } catch { v = {}; }
  if (!v || typeof v !== "object" || Array.isArray(v)) v = {};
  const d = DEFAULT_AI_PREFS, server = { baseUrl: str(v.server?.baseUrl, 200), model: str(v.server?.model, 120) };
  return {
    enabled: v.enabled === true, provider: IDS.includes(v.provider) ? v.provider : "disabled", localOnly: v.localOnly !== false, server,
    consentUrl: typeof v.consentUrl === "string" && (v.consentUrl === lanUrl(server.baseUrl) || v.consentUrl === cloudUrl(server.baseUrl)) ? v.consentUrl : null,
    deviceModel: typeof v.deviceModel === "string" ? v.deviceModel : null, includeDrafts: v.includeDrafts === true,
    timeoutSec: int(v.timeoutSec, 5, 600, d.timeoutSec), maxContextChars: int(v.maxContextChars, 500, 24000, d.maxContextChars), maxOutputTokens: int(v.maxOutputTokens, 50, 2000, d.maxOutputTokens),
    dailyLimit: int(v.dailyLimit, 0, 1000, d.dailyLimit), keepHistory: v.keepHistory !== false,
  };
}
export async function loadAiPrefs(db: SQLiteDatabase): Promise<AiPrefs> {
  return parseAiPrefs((await db.getFirstAsync<{ value: string }>("SELECT value FROM setting WHERE key = ?", [KEY]))?.value);
}
export async function saveAiPrefs(db: SQLiteDatabase, p: AiPrefs): Promise<AiPrefs> {
  const clean = parseAiPrefs(JSON.stringify(p)); // only known fields are ever written, so a key can never slip into the database
  await db.runAsync("INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [KEY, JSON.stringify(clean)]);
  return clean;
}
