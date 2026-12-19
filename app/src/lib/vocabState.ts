// The learner's state for each word shown in the Reader, taken from the real data: saved_word (+ status) and the FSRS review log.
// No second learning engine: "learning" means the word has at least one (not undone) review, "known" means the learner marked it.
// Languages are independent: every query is scoped to one language.
import type { SQLiteDatabase } from "expo-sqlite";
import { resolveKeys } from "./textlearn.ts";
import type { Lang } from "./reader.ts";
import { baseFormCandidates } from "./morphology.ts";

export type VocabState = "unrecognized" | "unknown" | "saved" | "learning" | "known";
export const VOCAB_STATES: VocabState[] = ["unknown", "saved", "learning", "known", "unrecognized"];
const RANK: Record<VocabState, number> = { unrecognized: 0, unknown: 1, saved: 2, learning: 3, known: 4 };
/** A surface form can match several dictionary entries (homographs): the furthest-along state wins. */
export const mergeStates = (s: VocabState[]): VocabState => s.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), "unrecognized" as VocabState);
export const stateOfSaved = (status: string, reviewed: boolean): VocabState => (status === "known" ? "known" : status === "learning" || reviewed ? "learning" : "saved");
export const STATE_LABEL: Record<VocabState, string> = { unknown: "New word", saved: "Saved", learning: "Learning", known: "Known", unrecognized: "Not in dictionary" };

const CHUNK = 400;
/** key (see wordKey) -> state, for every requested key. Keys with no dictionary entry are "unrecognized". */
export async function wordStates(content: SQLiteDatabase, user: SQLiteDatabase, lang: Lang, keys: string[]): Promise<Map<string, VocabState>> {
  const ids = await resolveKeys(content, lang, keys);
  if (lang === "en") {
    // No exact entry: carry the state of a likely base form ("lessons" -> "lesson"). A rule-based guess (see morphology.ts), used for colouring only.
    const guess = new Map<string, string[]>();
    for (const k of keys) if (!ids.get(k)?.length) { const c = baseFormCandidates(k); if (c.length) guess.set(k, c); }
    if (guess.size) {
      const base = await resolveKeys(content, lang, [...new Set([...guess.values()].flat())]);
      for (const [k, cands] of guess) for (const c of cands) if (base.get(c)?.length) { ids.set(k, base.get(c)!); break; }
    }
  }
  const all = [...new Set([...ids.values()].flat())];
  const saved = new Map<string, VocabState>();
  for (let i = 0; i < all.length; i += CHUNK) {
    const c = all.slice(i, i + CHUNK);
    const rows = await user.getAllAsync<{ ref: string; status: string; reviewed: number }>(
      `SELECT s.content_ref AS ref, s.status AS status,
              EXISTS(SELECT 1 FROM card c JOIN review_log l ON l.card_id = c.id WHERE c.saved_word_id = s.id AND l.undone_at_utc IS NULL) AS reviewed
         FROM saved_word s WHERE s.language_code = ? AND s.content_ref IN (${c.map(() => "?").join(",")})`, [lang, ...c]);
    for (const r of rows) saved.set(r.ref, stateOfSaved(r.status, r.reviewed === 1));
  }
  const out = new Map<string, VocabState>();
  for (const k of keys) {
    const found = ids.get(k);
    out.set(k, found?.length ? mergeStates(found.map((id) => saved.get(id) ?? "unknown")) : "unrecognized");
  }
  return out;
}
/** Counts per state over the tokens of a text (for "how much of this can I read?"). Plain tokens are ignored. */
export function summarize(tokens: { kind: string; key: string | null }[], states: Map<string, VocabState>): Record<VocabState, number> {
  const n: Record<VocabState, number> = { unknown: 0, saved: 0, learning: 0, known: 0, unrecognized: 0 };
  for (const t of tokens) {
    if (t.kind === "plain" || !t.key) continue;
    n[t.kind === "unrecognized" ? "unrecognized" : (states.get(t.key) ?? "unrecognized")]++;
  }
  return n;
}
