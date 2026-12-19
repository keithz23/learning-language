// Reusable, deterministic exercise engine (Phase 10 slice C). Pure: no database, no clock, no randomness (shuffles take a seed).
// Eight exercise types; every accepted answer is listed by the content author, so a grammatical alternative that the author did list is never
// marked wrong, and nothing here "judges" open text: an open-ended exercise is self-assessed and says so. No AI evaluation.
// Normalisation rules (also documented in docs/EXERCISES.md and mirrored for authoring checks in etl/grammar.py):
//   English: Unicode NFKC, lower case, curly quotes -> straight, punctuation . , ! ? ; : " ( ) ignored, spaces collapsed, and ONLY these
//            contractions equal their long form: n't~not (can't/cannot=can not, won't=will not, shan't=shall not), 'll~will, 're~are,
//            'm~am, 've~have, 'd~would, and 's~is after he/she/it/that/there/here/what/who/where/how. Others ('d=had, 's=has, possessive) are not guessed.
//   Chinese: Unicode NFKC, all spaces and punctuation ignored, characters compared exactly. Simplified characters are NOT equal to Traditional
//            ones; nothing is converted. Alternatives (e.g. 個 vs 位) must be listed as accepted answers.
export type Lang = "en" | "zh";
export type Stage = "guided" | "recall" | "application";
export type ExType = "mcq" | "fill" | "order" | "error-id" | "error-fix" | "match" | "transform" | "construct";
export const EX_TYPES: readonly ExType[] = ["mcq", "fill", "order", "error-id", "error-fix", "match", "transform", "construct"];
export const STAGES: readonly Stage[] = ["guided", "recall", "application"];

export type Choice = { text: string; correct: boolean; tag?: string };
type Base = { id: string; key: string; lang: Lang; stage: Stage; prompt: string; promptVi: string | null; explanationVi: string };
export type Exercise = Base & (
  | { type: "mcq"; choices: Choice[] }
  | { type: "fill"; answers: string[] }
  | { type: "order"; tokens: string[]; answers: string[][] }
  | { type: "error-id"; tokens: string[]; wrong: number[] }
  | { type: "error-fix"; sentence: string; answers: string[] }
  | { type: "match"; pairs: Array<{ left: string; right: string }> }
  | { type: "transform"; source: string; answers: string[]; selfAssess: boolean; modelAnswers: string[]; checklistVi: string | null }
  | { type: "construct"; words: string[]; answers: string[]; selfAssess: boolean; modelAnswers: string[]; checklistVi: string | null }
);
export type Answer =
  | { type: "mcq"; choice: number }
  | { type: "fill" | "error-fix" | "transform" | "construct"; text: string }
  | { type: "order"; tokens: string[] }
  | { type: "error-id"; index: number }
  | { type: "match"; pairs: Array<[number, number]> } // [index of left item, index of the right item chosen for it]
  | { type: "self"; rating: "yes" | "partly" | "no" };

export type Graded = "auto" | "self";
export type Outcome = {
  correct: boolean;
  graded: Graded; // 'self' = the learner judged their own open-ended answer; it never counts as demonstrated mastery
  given: string;
  expected: string[]; // accepted answers (or model answers for a self-assessed exercise), shown after answering
  category: string; // deterministic: 'blank' | an authored tag | 'near-miss' | 'incorrect' | 'self-partly' | 'self-no' | 'correct'
  explanationVi: string;
  checklistVi: string | null;
};

// ---------------------------------------------------------------- normalisation
const PUNCT_EN = /[.,!?;:"()]+/g;
const PUNCT_ZH = /[\s\u3000，。！？；：、「」『』（）《》〈〉【】〔〕,.!?;:'"“”‘’…—–\-·~～＿_/\\|]+/gu;
const SUBJ_S = /\b(he|she|it|that|there|here|what|who|where|how)'s\b/g;

export function normalize(text: string, lang: Lang): string {
  let s = text.normalize("NFKC").trim();
  if (lang === "zh") return s.replace(PUNCT_ZH, "");
  s = s.toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'");
  s = s.replace(/\bcan't\b/g, "can not").replace(/\bcannot\b/g, "can not").replace(/\bwon't\b/g, "will not").replace(/\bshan't\b/g, "shall not");
  s = s.replace(/\b([a-z]+)n't\b/g, "$1 not").replace(SUBJ_S, "$1 is");
  s = s.replace(/([a-z]+)'ll\b/g, "$1 will").replace(/([a-z]+)'re\b/g, "$1 are").replace(/([a-z]+)'m\b/g, "$1 am").replace(/([a-z]+)'ve\b/g, "$1 have").replace(/([a-z]+)'d\b/g, "$1 would");
  return s.replace(PUNCT_EN, " ").replace(/\s+/g, " ").trim();
}
const joinTokens = (t: string[], lang: Lang) => t.join(lang === "zh" ? "" : " ");
export const sameText = (a: string, b: string, lang: Lang): boolean => normalize(a, lang) === normalize(b, lang);

/** Edit distance of at most `max` (small, dependency-free). */
export function withinEdits(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= max;
}

// ---------------------------------------------------------------- parsing (a pack is untrusted input: a malformed exercise is skipped, never shown broken)
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isStrs = (v: unknown, lo = 1): v is string[] => Array.isArray(v) && v.length >= lo && v.every(isStr);
export type ExerciseRow = {
  id: string; ex_key: string; type: string; stage: string; prompt: string; prompt_vi: string | null; data_json: string; explanation_vi: string; self_assess: number;
};
export function parseExercise(r: ExerciseRow, lang: Lang): Exercise | null {
  let b: any;
  try { b = JSON.parse(r.data_json); } catch { return null; }
  if (!b || typeof b !== "object" || !isStr(r.prompt) || !isStr(r.explanation_vi)) return null;
  if (!(STAGES as readonly string[]).includes(r.stage) || !(EX_TYPES as readonly string[]).includes(r.type)) return null;
  const base: Base = { id: r.id, key: r.ex_key, lang, stage: r.stage as Stage, prompt: r.prompt, promptVi: r.prompt_vi, explanationVi: r.explanation_vi };
  const self = r.self_assess === 1;
  switch (r.type as ExType) {
    case "mcq": {
      const c = b.choices;
      if (!Array.isArray(c) || c.length < 2 || !c.every((x: any) => isStr(x?.text) && typeof x.correct === "boolean") || c.filter((x: any) => x.correct).length !== 1) return null;
      return { ...base, type: "mcq", choices: c.map((x: any) => ({ text: x.text, correct: x.correct, ...(isStr(x.tag) ? { tag: x.tag } : {}) })) };
    }
    case "fill":
      return isStrs(b.answers) && r.prompt.split("____").length === 2 ? { ...base, type: "fill", answers: b.answers } : null;
    case "order":
      return isStrs(b.tokens, 3) && Array.isArray(b.answers) && b.answers.length > 0 && b.answers.every((a: unknown) => isStrs(a) && [...(a as string[])].sort().join("\u0001") === [...b.tokens].sort().join("\u0001"))
        ? { ...base, type: "order", tokens: b.tokens, answers: b.answers } : null;
    case "error-id":
      return isStrs(b.tokens, 3) && Array.isArray(b.wrong) && b.wrong.length > 0 && b.wrong.every((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < b.tokens.length)
        ? { ...base, type: "error-id", tokens: b.tokens, wrong: b.wrong } : null;
    case "error-fix":
      return isStr(b.sentence) && isStrs(b.answers) ? { ...base, type: "error-fix", sentence: b.sentence, answers: b.answers } : null;
    case "match":
      return Array.isArray(b.pairs) && b.pairs.length >= 3 && b.pairs.every((p: any) => isStr(p?.left) && isStr(p?.right)) ? { ...base, type: "match", pairs: b.pairs.map((p: any) => ({ left: p.left, right: p.right })) } : null;
    case "transform":
    case "construct": {
      const answers = self ? [] : b.answers, model = self ? b.modelAnswers : [];
      if (self ? !isStrs(model) || !isStr(b.checklistVi) : !isStrs(answers)) return null;
      const common = { selfAssess: self, answers: answers as string[], modelAnswers: model as string[], checklistVi: isStr(b.checklistVi) ? b.checklistVi : null };
      if (r.type === "transform") return isStr(b.source) ? { ...base, type: "transform", source: b.source, ...common } : null;
      return { ...base, type: "construct", words: isStrs(b.words) ? b.words : [], ...common };
    }
  }
  return null;
}

// ---------------------------------------------------------------- shuffles (deterministic for a seed)
function shuffled<T>(items: T[], seed: number): T[] {
  const a = [...items];
  let x = (seed >>> 0) || 1;
  for (let i = a.length - 1; i > 0; i--) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const seedOf = (id: string, seed: number) => { let h = 0x811c9dc5 ^ seed; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
/** Display order of a multiple-choice exercise's options (indices into `choices`). */
export const choiceOrder = (e: Extract<Exercise, { type: "mcq" }>, seed = 0): number[] => shuffled(e.choices.map((_, i) => i), seedOf(e.id, seed));
/** Display order of the right-hand column of a matching exercise. Never leaves the pairs in their authored order. */
export const matchOrder = (e: Extract<Exercise, { type: "match" }>, seed = 0): number[] => {
  const idx = e.pairs.map((_, i) => i);
  const out = shuffled(idx, seedOf(e.id, seed));
  return out.every((v, i) => v === i) && idx.length > 1 ? [...out.slice(1), out[0]] : out;
};
/** Tokens of a sentence-ordering exercise as the learner first sees them: scrambled, never the answer order. */
export function orderTokens(e: Extract<Exercise, { type: "order" }>, seed = 0): number[] {
  const idx = e.tokens.map((_, i) => i);
  const isAnswer = (o: number[]) => e.answers.some((a) => joinTokens(a, e.lang) === joinTokens(o.map((i) => e.tokens[i]), e.lang));
  let out = shuffled(idx, seedOf(e.id, seed)), n = 1;
  while (isAnswer(out) && n < 8) out = shuffled(idx, seedOf(e.id, seed + n++));
  return out;
}

// ---------------------------------------------------------------- grading
const wrap = (e: Exercise, o: Partial<Outcome> & { correct: boolean; given: string; expected: string[] }): Outcome => ({
  graded: "auto", category: o.correct ? "correct" : "incorrect", explanationVi: e.explanationVi, checklistVi: null, ...o,
});
export type KnownMistake = { wrong: string; tag: string };

/** Grade one answer. `mistakes` (the lesson's authored common mistakes) lets a typed answer be tagged with the author's own category. */
export function grade(e: Exercise, a: Answer | null, mistakes: KnownMistake[] = []): Outcome {
  const L = e.lang;
  const typed = (accepted: string[], text: string | null, show: string[]): Outcome => {
    const given = (text ?? "").trim();
    if (!given) return wrap(e, { correct: false, given: "", expected: show, category: "blank" });
    const n = normalize(given, L);
    if (accepted.some((x) => normalize(x, L) === n)) return wrap(e, { correct: true, given, expected: show });
    const known = mistakes.find((m) => normalize(m.wrong, L) === n);
    if (known) return wrap(e, { correct: false, given, expected: show, category: known.tag });
    const near = n.length >= 4 && accepted.some((x) => withinEdits(normalize(x, L), n, 1));
    return wrap(e, { correct: false, given, expected: show, category: near ? "near-miss" : "incorrect" });
  };
  if (e.type === "transform" || e.type === "construct") {
    if (e.selfAssess) {
      const r = a && a.type === "self" ? a.rating : null;
      return wrap(e, { correct: r === "yes", graded: "self", given: r ?? "", expected: e.modelAnswers, category: r === "yes" ? "correct" : r === "partly" ? "self-partly" : "self-no", checklistVi: e.checklistVi });
    }
    return typed(e.answers, a && "text" in a ? a.text : null, e.answers);
  }
  switch (e.type) {
    case "mcq": {
      const right = e.choices.filter((c) => c.correct).map((c) => c.text);
      const c = a && a.type === "mcq" ? e.choices[a.choice] : undefined;
      if (!c) return wrap(e, { correct: false, given: "", expected: right, category: "blank" });
      return wrap(e, { correct: c.correct, given: c.text, expected: right, category: c.correct ? "correct" : c.tag ?? "incorrect" });
    }
    case "fill": return typed(e.answers, a && a.type === "fill" ? a.text : null, e.answers);
    case "error-fix": return typed(e.answers, a && a.type === "error-fix" ? a.text : null, e.answers);
    case "order": {
      const got = a && a.type === "order" ? a.tokens : null;
      const show = e.answers.map((x) => joinTokens(x, L));
      if (!got || got.length === 0) return wrap(e, { correct: false, given: "", expected: show, category: "blank" });
      const g = normalize(joinTokens(got, L), L);
      return wrap(e, { correct: got.length === e.tokens.length && show.some((x) => normalize(x, L) === g), given: joinTokens(got, L), expected: show });
    }
    case "error-id": {
      const i = a && a.type === "error-id" ? a.index : -1;
      const show = e.wrong.map((w) => e.tokens[w]);
      if (i < 0 || i >= e.tokens.length) return wrap(e, { correct: false, given: "", expected: show, category: "blank" });
      return wrap(e, { correct: e.wrong.includes(i), given: e.tokens[i], expected: show, category: e.wrong.includes(i) ? "correct" : "wrong-word-chosen" });
    }
    case "match": {
      const got = a && a.type === "match" ? a.pairs : [];
      const show = e.pairs.map((p) => `${p.left} = ${p.right}`);
      if (got.length === 0) return wrap(e, { correct: false, given: "", expected: show, category: "blank" });
      const ok = got.length === e.pairs.length && new Set(got.map((p) => p[0])).size === e.pairs.length && got.every(([l, r]) => l === r);
      return wrap(e, { correct: ok, given: got.map(([l, r]) => `${e.pairs[l]?.left ?? "?"} = ${e.pairs[r]?.right ?? "?"}`).join("; "), expected: show });
    }
  }
}

export type Score = { correct: number; total: number; pct: number };
export const score = (o: Array<{ correct: boolean }>): Score => {
  const correct = o.filter((x) => x.correct).length;
  return { correct, total: o.length, pct: o.length ? Math.round((correct / o.length) * 100) : 0 };
};

/** A practice set: the exercises of one stage, answered in order. Pure state machine used by the lesson screen and by tests. */
export class Round {
  readonly items: Exercise[];
  readonly results: Array<{ exercise: Exercise; outcome: Outcome } | undefined>;
  index = 0;
  constructor(items: Exercise[]) { this.items = items; this.results = items.map(() => undefined); }
  get current(): Exercise | null { return this.items[this.index] ?? null; }
  get done(): boolean { return this.index >= this.items.length; }
  submit(a: Answer | null, mistakes: KnownMistake[] = []): Outcome {
    const ex = this.current;
    if (!ex) throw new Error("round is finished");
    const outcome = grade(ex, a, mistakes);
    this.results[this.index] = { exercise: ex, outcome };
    return outcome;
  }
  next(): void { if (!this.results[this.index]) throw new Error("answer before moving on"); this.index++; }
  /** A new round of only the exercises answered incorrectly (self-assessed 'partly'/'no' included). */
  retry(): Round { return new Round(this.results.filter((r) => r && !r.outcome.correct).map((r) => r!.exercise)); }
  get score(): Score { return score(this.results.filter(Boolean).map((r) => r!.outcome)); }
}
