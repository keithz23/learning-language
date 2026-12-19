// Dictation: deterministic comparison of what the learner typed with the transcript. No AI, no network.
//
// RULES (documented in docs/DICTATION.md):
//  English  - Unicode NFC; case ignored; curly apostrophes become '; punctuation ignored except an apostrophe or hyphen INSIDE a word;
//             whitespace collapsed; numbers are compared as typed ("3" is not "three"). Common contractions (don't, I'm, you're, I'll, I've,
//             can't, won't...) are accepted written either way ("don't" = "do not") and the result says so; strict mode compares as typed.
//             Ambiguous 's (it's, he's) is never expanded. Spelling must be exact: a wrong spelling is a wrong word.
//  Chinese  - Unicode NFKC; whitespace and all punctuation ignored (full-width or ASCII); compared character by character. Simplified and
//             Traditional forms are DIFFERENT characters: a simplified answer is wrong, with a note naming the Traditional form, unless the
//             learner explicitly turned on "accept simplified forms". Word-level results come from the expected sentence's word split.
//  Score    - alignment by edit distance on tokens (English words, Chinese characters). accuracy = matched tokens / the larger of the expected
//             and typed token counts, as a whole percent. A sentence is "correct" only when every token matches.
export type Lang = "en" | "zh";
export type OpKind = "match" | "wrong" | "missing" | "extra";
export type Op = { kind: OpKind; expected?: string; answer?: string; note?: string };
export type DictationResult = {
  accuracy: number; correct: boolean; ops: Op[];
  missing: string[]; wrong: Array<{ expected: string; answer: string; note?: string }>; extra: string[];
  /** Expected words the learner missed or got wrong, deduplicated: what to offer for saving. */
  focusWords: string[];
  notes: string[];
};
export type Options = {
  contractions?: "accept" | "strict";
  acceptVariants?: boolean; // zh: treat a known simplified form as correct (default false)
  variantOf?: (expectedChar: string, answerChar: string) => boolean; // zh: is answerChar the simplified form of expectedChar?
  words?: string[]; // zh: the expected sentence split into words (for word-level feedback)
};

const CONTRACTIONS: Record<string, string[]> = {
  "don't": ["do", "not"], "doesn't": ["does", "not"], "didn't": ["did", "not"], "isn't": ["is", "not"], "aren't": ["are", "not"], "wasn't": ["was", "not"],
  "weren't": ["were", "not"], "haven't": ["have", "not"], "hasn't": ["has", "not"], "hadn't": ["had", "not"], "won't": ["will", "not"], "can't": ["can", "not"],
  "couldn't": ["could", "not"], "wouldn't": ["would", "not"], "shouldn't": ["should", "not"], "mustn't": ["must", "not"],
  "i'm": ["i", "am"], "you're": ["you", "are"], "we're": ["we", "are"], "they're": ["they", "are"],
  "i'll": ["i", "will"], "you'll": ["you", "will"], "he'll": ["he", "will"], "she'll": ["she", "will"], "we'll": ["we", "will"], "they'll": ["they", "will"],
  "i've": ["i", "have"], "you've": ["you", "have"], "we've": ["we", "have"], "they've": ["they", "have"],
  "i'd": ["i", "would"], "let's": ["let", "us"],
};
// "cannot" is one written word for can + not
const COMPOUNDS: Record<string, string[]> = { cannot: ["can", "not"] };

type Tok = { t: string; surface: string; group: number };

export function tokensEn(text: string, contractions: "accept" | "strict" = "accept"): Tok[] {
  const s = text.normalize("NFC").toLowerCase().replace(/[\u2018\u2019\u02bc`´]/g, "'").replace(/[\u2010-\u2015]/g, "-");
  const words = s.replace(/[^\p{L}\p{N}'\- ]+/gu, " ").split(/\s+/).map((w) => w.replace(/^['\-]+|['\-]+$/g, "")).filter(Boolean);
  const out: Tok[] = [];
  let g = 0;
  for (const w of words) {
    const exp = contractions === "accept" ? CONTRACTIONS[w] ?? COMPOUNDS[w] : undefined;
    if (exp) { exp.forEach((t) => out.push({ t, surface: w, group: g })); } else out.push({ t: w, surface: w, group: g });
    g++;
  }
  return out;
}

export function tokensZh(text: string): Tok[] {
  const chars = [...text.normalize("NFKC")].filter((c) => /[\p{L}\p{N}]/u.test(c) && !/\s/u.test(c));
  return chars.map((c, i) => ({ t: c, surface: c, group: i }));
}

// A substitution costs less than a missing plus an extra token (3 < 2+2) so a single replaced word is reported as wrong, but two
// substitutions never beat keeping a matching word in between: matches are maximised.
const SUB = 3, GAP = 2;
/** Edit-distance alignment; ties prefer match, then wrong (substitution), then missing, then extra, so output is deterministic. */
function align(exp: Tok[], ans: Tok[], eq: (e: Tok, a: Tok) => boolean): Array<{ kind: OpKind; e?: Tok; a?: Tok }> {
  const n = exp.length, m = ans.length;
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i][0] = i * GAP;
  for (let j = 0; j <= m; j++) d[0][j] = j * GAP;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++)
    d[i][j] = Math.min(d[i - 1][j - 1] + (eq(exp[i - 1], ans[j - 1]) ? 0 : SUB), d[i - 1][j] + GAP, d[i][j - 1] + GAP);
  const ops: Array<{ kind: OpKind; e?: Tok; a?: Tok }> = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && eq(exp[i - 1], ans[j - 1]) && d[i][j] === d[i - 1][j - 1]) { ops.push({ kind: "match", e: exp[i - 1], a: ans[j - 1] }); i--; j--; }
    else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + SUB) { ops.push({ kind: "wrong", e: exp[i - 1], a: ans[j - 1] }); i--; j--; }
    else if (i > 0 && d[i][j] === d[i - 1][j] + GAP) { ops.push({ kind: "missing", e: exp[i - 1] }); i--; }
    else { ops.push({ kind: "extra", a: ans[j - 1] }); j--; }
  }
  return ops.reverse();
}

export function compare(lang: Lang, expected: string, answer: string, opt: Options = {}): DictationResult {
  const notes: string[] = [];
  const strict = opt.contractions === "strict";
  const exp = lang === "en" ? tokensEn(expected, strict ? "strict" : "accept") : tokensZh(expected);
  const ans = lang === "en" ? tokensEn(answer, strict ? "strict" : "accept") : tokensZh(answer);
  const eq = (e: Tok, a: Tok): boolean => e.t === a.t || (lang === "zh" && !!opt.acceptVariants && !!opt.variantOf?.(e.t, a.t));
  const raw = align(exp, ans, eq);

  // English: a contraction counts as one unit in the report; note when it was written the other way
  const ops: Op[] = [];
  const seenGroup = new Set<string>();
  for (const o of raw) {
    const e = o.e, a = o.a;
    if (o.kind === "match") {
      if (lang === "en" && e && a && e.surface !== a.surface && !seenGroup.has(`n${e.group}:${a.group}`)) {
        seenGroup.add(`n${e.group}:${a.group}`);
        if (e.surface in CONTRACTIONS || e.surface in COMPOUNDS || a.surface in CONTRACTIONS || a.surface in COMPOUNDS) notes.push(`"${e.surface}" and "${a.surface}" are accepted as the same (contraction written in full or the reverse)`);
      }
      ops.push({ kind: "match", expected: e!.t, answer: a!.t });
    } else if (o.kind === "wrong") {
      const note = lang === "zh" && opt.variantOf?.(e!.t, a!.t) ? `${a!.t} is the simplified form of ${e!.t}; this exercise expects Traditional characters` : undefined;
      if (note) notes.push(note);
      ops.push({ kind: "wrong", expected: e!.t, answer: a!.t, ...(note ? { note } : {}) });
    } else if (o.kind === "missing") ops.push({ kind: "missing", expected: e!.t });
    else ops.push({ kind: "extra", answer: a!.t });
  }

  const matched = ops.filter((o) => o.kind === "match").length;
  const denom = Math.max(exp.length, ans.length);
  const accuracy = denom === 0 ? 0 : Math.round((matched / denom) * 100);
  const correct = exp.length > 0 && ops.every((o) => o.kind === "match");

  const missing = ops.filter((o) => o.kind === "missing").map((o) => o.expected!);
  const wrong = ops.filter((o) => o.kind === "wrong").map((o) => ({ expected: o.expected!, answer: o.answer!, ...(o.note ? { note: o.note } : {}) }));
  const extra = ops.filter((o) => o.kind === "extra").map((o) => o.answer!);

  let focusWords: string[];
  if (lang === "zh" && opt.words?.length) {
    // map each expected character to the word that contains it, then report whole words
    const owner: number[] = [];
    opt.words.forEach((w, wi) => [...tokensZh(w)].forEach(() => owner.push(wi)));
    let ei = 0;
    const bad = new Set<number>();
    for (const o of raw) { if (o.kind === "extra") continue; if (o.kind !== "match" && owner[ei] !== undefined) bad.add(owner[ei]); ei++; }
    focusWords = [...bad].sort((x, y) => x - y).map((i) => opt.words![i]);
  } else {
    focusWords = [...new Set([...missing, ...wrong.map((w) => w.expected)])];
  }
  return { accuracy, correct, ops, missing, wrong, extra, focusWords, notes: [...new Set(notes)] };
}

/** A round of dictation over sentences: tracks the last result per sentence and the sentences still to retry. Pure; persistence is separate. */
export type RoundItem = { ord: number; text: string };
export class DictationRound {
  private items: RoundItem[];
  private results = new Map<number, DictationResult>();
  private attempts = new Map<number, number>();
  position = 0;
  constructor(items: RoundItem[]) { this.items = items.slice(); }
  get current(): RoundItem | undefined { return this.items[this.position]; }
  get size(): number { return this.items.length; }
  submit(lang: Lang, answer: string, opt: Options = {}): { result: DictationResult; attemptNo: number } {
    const it = this.current;
    if (!it) throw new Error("round is finished");
    const result = compare(lang, it.text, answer, opt);
    const attemptNo = (this.attempts.get(it.ord) ?? 0) + 1;
    this.attempts.set(it.ord, attemptNo);
    this.results.set(it.ord, result);
    return { result, attemptNo };
  }
  advance(): boolean { if (this.position < this.items.length - 1) { this.position++; return true; } return false; }
  get finished(): boolean { return this.items.every((i) => this.results.has(i.ord)); }
  get incorrect(): RoundItem[] { return this.items.filter((i) => this.results.get(i.ord)?.correct !== true); }
  /** Start over with only the sentences that were not answered correctly. Attempt counts carry on. */
  retryIncorrect(): DictationRound | null {
    const bad = this.incorrect;
    if (!bad.length) return null;
    const r = new DictationRound(bad);
    r.attempts = new Map(this.attempts);
    return r;
  }
  summary(): { sentences: number; correct: number; averageAccuracy: number } {
    const rs = [...this.results.values()];
    return { sentences: rs.length, correct: rs.filter((r) => r.correct).length, averageAccuracy: rs.length ? Math.round(rs.reduce((s, r) => s + r.accuracy, 0) / rs.length) : 0 };
  }
}
