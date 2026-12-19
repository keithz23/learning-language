// Unified Mistake Notebook (Phase 10 slice D): ONE read model over the history that already exists. Nothing is copied:
//   grammar + reading-comprehension answers  -> exercise_attempt (new in schema v9, the only per-answer history that was missing)
//   dictation                                -> dictation_attempt (Phase 9)
//   vocabulary                               -> review_log rated Again (1), joined to its card
// A "mistake" is one thing you got wrong (an exercise, a dictation sentence, a flashcard), however many times. attempts = failed attempts;
// status: open (the latest answer is still wrong), resolved (the latest answer is right), dismissed (you chose to hide it; a newer failure reopens it).
// Error categories are deterministic: an author's own tag (a tagged distractor or a listed common mistake), 'blank', 'near-miss' (one character away from an accepted
// answer), 'wrong-word-chosen', 'incorrect', dictation: 'missing-word' | 'wrong-word' | 'extra-word', flashcards: 'forgot'. No linguistic cause is inferred from text differences.
import type { SQLiteDatabase } from "expo-sqlite";

export type Lang = "en" | "zh";
export type Skill = "grammar" | "reading" | "dictation" | "vocabulary";
export const SKILLS: readonly Skill[] = ["grammar", "reading", "dictation", "vocabulary"];
export const SKILL_TEXT: Record<Skill, string> = { grammar: "Grammar", reading: "Reading", dictation: "Dictation", vocabulary: "Vocabulary" };
export type Status = "open" | "resolved" | "dismissed";
export type Mistake = {
  key: string; skill: Skill; lang: Lang; prompt: string; expected: string[]; given: string; category: string; explanation: string;
  attempts: number; // failed attempts
  total: number; // all attempts of this item
  lastAt: string; // last failure
  status: Status;
  conceptId: string | null; // related grammar concept (only where the data says so)
  lexemeRef: string | null; // related dictionary entry (only where the data says so)
  retry: { kind: "exercise"; exerciseKey: string; sourceKind: "grammar" | "reading"; sourceId: string } | { kind: "dictation"; sourceKind: string; sourceId: string; ord: number } | { kind: "card"; cardId: string };
  lookup: string[]; // words worth looking up (dictation: the expected words that were missed or wrong)
};
export type Filter = { lang?: Lang; skill?: Skill; status?: Status | "any"; repeatedOnly?: boolean; sinceDays?: number; limit?: number };

const parse = <T,>(s: string | null | undefined, fallback: T): T => { try { return s ? (JSON.parse(s) as T) : fallback; } catch { return fallback; } };
const DEFAULT_SINCE_DAYS = 120;

async function dismissals(db: SQLiteDatabase): Promise<Map<string, string>> {
  const rows = await db.getAllAsync<{ mistake_key: string; dismissed_at_utc: string }>("SELECT mistake_key, dismissed_at_utc FROM mistake_dismissed");
  return new Map(rows.map((r) => [r.mistake_key, r.dismissed_at_utc]));
}

type Row = { key: string; ok: boolean; at: string; given: string; category: string; expected: string[]; explanation: string };
function fold(rows: Row[]): { failures: number; total: number; lastFail: Row | null; latestOk: boolean } {
  let failures = 0, lastFail: Row | null = null;
  for (const r of rows) if (!r.ok) { failures++; lastFail = r; }
  return { failures, total: rows.length, lastFail, latestOk: rows.length ? rows[rows.length - 1].ok : true };
}

export async function listMistakes(db: SQLiteDatabase, f: Filter = {}): Promise<Mistake[]> {
  const since = new Date(Date.now() - (f.sinceDays ?? DEFAULT_SINCE_DAYS) * 86400000).toISOString();
  const langs: Lang[] = f.lang ? [f.lang] : ["en", "zh"];
  const dis = await dismissals(db);
  const out: Mistake[] = [];
  const add = (m: Omit<Mistake, "status">, latestOk: boolean) => {
    const dAt = dis.get(m.key);
    const status: Status = latestOk ? "resolved" : dAt && dAt >= m.lastAt ? "dismissed" : "open";
    out.push({ ...m, status });
  };
  for (const lang of langs) {
    if (!f.skill || f.skill === "grammar" || f.skill === "reading") {
      const rows = await db.getAllAsync<any>(
        `SELECT source_kind, source_id, exercise_key, concept_id, ex_type, prompt, expected_json, given, correct, category, explanation, lexeme_ref, at_utc
           FROM exercise_attempt WHERE language_code = ? AND exercise_key IN (SELECT exercise_key FROM exercise_attempt WHERE language_code = ? AND correct = 0 AND at_utc >= ?)
          ${f.skill ? "AND source_kind = ?" : ""} ORDER BY at_utc, rowid`, f.skill ? [lang, lang, since, f.skill] : [lang, lang, since]);
      const g = new Map<string, any[]>();
      for (const r of rows) (g.get(r.exercise_key) ?? g.set(r.exercise_key, []).get(r.exercise_key)!).push(r);
      for (const [k, list] of g) {
        const x = fold(list.map((r) => ({ key: k, ok: r.correct === 1, at: r.at_utc, given: r.given, category: r.category, expected: parse<string[]>(r.expected_json, []), explanation: r.explanation })));
        if (!x.lastFail) continue;
        const last = list[list.length - 1];
        add({ key: `ex:${k}`, skill: last.source_kind, lang, prompt: last.prompt, expected: x.lastFail.expected, given: x.lastFail.given, category: x.lastFail.category, explanation: x.lastFail.explanation,
              attempts: x.failures, total: x.total, lastAt: x.lastFail.at, conceptId: last.concept_id, lexemeRef: last.lexeme_ref,
              retry: { kind: "exercise", exerciseKey: k, sourceKind: last.source_kind, sourceId: last.source_id }, lookup: [] }, x.latestOk);
      }
    }
    if (!f.skill || f.skill === "dictation") {
      const rows = await db.getAllAsync<any>(
        `SELECT source_kind, source_id, sentence_ord, expected, answer, accuracy_pct, missing_json, wrong_json, extra_json, at_utc FROM dictation_attempt
          WHERE language_code = ? AND (source_kind || ':' || source_id || ':' || sentence_ord) IN
            (SELECT source_kind || ':' || source_id || ':' || sentence_ord FROM dictation_attempt WHERE language_code = ? AND accuracy_pct < 100 AND at_utc >= ?) ORDER BY at_utc, rowid`, [lang, lang, since]);
      const g = new Map<string, any[]>();
      for (const r of rows) { const k = `${r.source_kind}:${r.source_id}:${r.sentence_ord}`; (g.get(k) ?? g.set(k, []).get(k)!).push(r); }
      for (const [k, list] of g) {
        const fails = list.filter((r) => r.accuracy_pct < 100);
        const lf = fails[fails.length - 1], missing = parse<string[]>(lf.missing_json, []), wrong = parse<Array<{ expected: string; answer: string }>>(lf.wrong_json, []), extra = parse<string[]>(lf.extra_json, []);
        const category = wrong.length ? "wrong-word" : missing.length ? "missing-word" : extra.length ? "extra-word" : "incorrect";
        const bits = [wrong.length ? `Wrong: ${wrong.map((w) => `${w.answer} → ${w.expected}`).join(", ")}` : "", missing.length ? `Missing: ${missing.join(" ")}` : "", extra.length ? `Extra: ${extra.join(" ")}` : ""].filter(Boolean);
        add({ key: `dict:${k}`, skill: "dictation", lang, prompt: "Listen and type the sentence", expected: [lf.expected], given: lf.answer, category, explanation: bits.join(" · "),
              attempts: fails.length, total: list.length, lastAt: lf.at_utc, conceptId: null, lexemeRef: null,
              retry: { kind: "dictation", sourceKind: lf.source_kind, sourceId: lf.source_id, ord: lf.sentence_ord }, lookup: [...new Set([...missing, ...wrong.map((w) => w.expected)])].slice(0, 6) },
            list[list.length - 1].accuracy_pct === 100);
      }
    }
    if (!f.skill || f.skill === "vocabulary") {
      const rows = await db.getAllAsync<any>(
        `SELECT l.card_id, l.rating, l.reviewed_at_utc, c.front, c.back, c.content_ref FROM review_log l JOIN card c ON c.id = l.card_id
          WHERE c.language_code = ? AND l.card_id IN (SELECT card_id FROM review_log WHERE rating = 1 AND reviewed_at_utc >= ?) ORDER BY l.reviewed_at_utc, l.rowid`, [lang, since]);
      const g = new Map<string, any[]>();
      for (const r of rows) (g.get(r.card_id) ?? g.set(r.card_id, []).get(r.card_id)!).push(r);
      for (const [id, list] of g) {
        const fails = list.filter((r) => r.rating === 1);
        const lf = fails[fails.length - 1], last = list[list.length - 1];
        add({ key: `card:${id}`, skill: "vocabulary", lang, prompt: lf.front, expected: [lf.back], given: "", category: "forgot", explanation: "Rated Again in review.",
              attempts: fails.length, total: list.length, lastAt: lf.reviewed_at_utc, conceptId: null, lexemeRef: lf.content_ref ?? null, retry: { kind: "card", cardId: id }, lookup: [lf.front] }, last.rating > 1);
      }
    }
  }
  let res = out.filter((m) => (f.status && f.status !== "any" ? m.status === f.status : f.status === "any" ? true : m.status !== "dismissed" && m.status !== "resolved"));
  if (f.repeatedOnly) res = res.filter((m) => m.attempts >= 2);
  res.sort((a, b) => b.attempts - a.attempts || (a.lastAt < b.lastAt ? 1 : -1));
  return f.limit ? res.slice(0, f.limit) : res;
}

export type NotebookSummary = { open: number; repeated: number; byGrammarConcept: Map<string, number>; bySkill: Record<Skill, number> };
export async function summarize(db: SQLiteDatabase, lang?: Lang): Promise<NotebookSummary> {
  const open = await listMistakes(db, { lang, status: "open" });
  const bySkill: Record<Skill, number> = { grammar: 0, reading: 0, dictation: 0, vocabulary: 0 };
  const byGrammarConcept = new Map<string, number>();
  for (const m of open) { bySkill[m.skill]++; if (m.conceptId) byGrammarConcept.set(m.conceptId, (byGrammarConcept.get(m.conceptId) ?? 0) + 1); }
  return { open: open.length, repeated: open.filter((m) => m.attempts >= 2).length, byGrammarConcept, bySkill };
}

export async function dismiss(db: SQLiteDatabase, key: string, now = new Date()): Promise<void> {
  await db.runAsync("INSERT INTO mistake_dismissed(mistake_key, dismissed_at_utc) VALUES (?,?) ON CONFLICT(mistake_key) DO UPDATE SET dismissed_at_utc = excluded.dismissed_at_utc", [key, now.toISOString()]);
}
export async function restore(db: SQLiteDatabase, key: string): Promise<void> {
  await db.runAsync("DELETE FROM mistake_dismissed WHERE mistake_key = ?", [key]);
}
