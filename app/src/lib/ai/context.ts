// Builds the smallest useful context for ONE task. Allow-list only: every field that can reach a provider is named here; nothing is copied from a table wholesale.
// Never included: recordings, notes, deck names, review history, the full mistake list, ids of the learner's rows, or anything about the other language.
import type { Detail } from "../contentDb.ts";
import type { Exercise } from "../exerciseEngine.ts";
import type { Concept } from "../grammarPack.ts";
import type { LearnerContext } from "../learnerContext.ts";
import type { Lang } from "./types.ts";

/** dictionary: a row from the installed dictionary. reviewed: approved project content. draft: written but NOT reviewed. */
export type Trust = "dictionary" | "reviewed" | "draft";
export type RefKind = "dictionary" | "grammar" | "reading" | "transcript" | "exercise" | "curriculum";
export type RefItem = { ref: string; kind: RefKind; trust: Trust; title: string; text: string };
export const TRUST_TEXT: Record<Trust, string> = { dictionary: "dictionary entry", reviewed: "reviewed content", draft: "UNREVIEWED DRAFT, may be wrong" };

export type TaskId = "explain_vocabulary" | "explain_grammar" | "explain_answer" | "explain_dictation" | "generate_examples" | "writing_feedback" | "suggest_practice" | "roleplay_turn";
export type LearnerPart = {
  goals?: { minutesPerDay: number; targetDate: string | null };
  concept?: { level: string; completed: boolean };
  relatedMistakes?: Array<{ given: string; expected: string }>;
};
export type AssembledContext = {
  lang: Lang; learner: LearnerPart;
  /** What the model sees: short handles (R1, R2, ...) so a small model does not have to copy long ids. `ref` keeps the stable id on this phone. */
  items: Array<RefItem & { handle: string }>;
  dropped: Array<{ ref: string; why: "draft" | "limit" }>;
  chars: number;
};
const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);
const lines = (a: Array<string | null | undefined | false>) => a.filter((x): x is string => typeof x === "string" && x.trim() !== "").join("\n");
export const MAX_ITEM_CHARS = 1800;

// --- one converter per kind of knowledge; stable ids in, plain text out ---
export const dictionaryItem = (d: Detail): RefItem => ({
  ref: `dictionary:${d.id}`, kind: "dictionary", trust: "dictionary", title: d.lemma,
  text: lines([
    `${d.lemma}${d.pos ? ` (${d.pos})` : ""}`,
    d.pronunciations.length > 0 && `Pronunciation: ${[...new Set(d.pronunciations.filter((p) => p.type !== "pinyin-numbered").map((p) => p.value))].slice(0, 3).join(", ")}`,
    // "unverified" glosses are hidden in the app and must not reach a model as fact either
    ...d.senses.slice(0, 5).map((s) => { const g = s.glosses.filter((x) => x.quality !== "unverified").map((x) => x.text); const m = [s.definition, g.join("; ")].filter(Boolean).join(" / "); return m ? `- ${m}` : null; }),
  ]),
});
const trustOf = (approved: boolean): Trust => (approved ? "reviewed" : "draft");
export const grammarItem = (c: Concept): RefItem => ({
  ref: `grammar:${c.id}`, kind: "grammar", trust: trustOf(c.reviewStatus === "approved" && !c.fixture), title: c.title,
  text: lines([
    `${c.title} / ${c.titleVi}`, `Pattern: ${c.pattern}`, c.summaryVi,
    ...(c.rules as unknown[]).slice(0, 5).map((r) => `- ${typeof r === "string" ? r : Object.values(r as object).filter((x) => typeof x === "string").join(": ")}`),
    c.noteLocal, ...c.examples.filter((e) => e.polarity === "positive").slice(0, 4).map((e) => `Example: ${e.text} = ${e.vi}`),
    ...c.mistakes.slice(0, 3).map((m) => `Common mistake: "${m.wrong}" should be "${m.right}". ${m.whyVi}`),
  ]),
});
export const passageItem = (p: { id: string; title: string; approved: boolean; sentences: string[]; around?: number; transcript?: boolean }): RefItem => {
  const from = p.around === undefined ? 0 : Math.max(0, p.around - 1), to = p.around === undefined ? 12 : p.around + 2; // one sentence before and after is enough to explain a sentence
  return { ref: `${p.transcript ? "transcript" : "reading"}:${p.id}${p.around === undefined ? "" : `#${p.around}`}`, kind: p.transcript ? "transcript" : "reading", trust: trustOf(p.approved), title: p.title, text: p.sentences.slice(from, to).join("\n") };
};
export const exerciseItem = (e: Exercise, approved: boolean): RefItem => ({ ref: `exercise:${e.id}`, kind: "exercise", trust: trustOf(approved), title: clip(e.prompt, 60), text: lines([e.prompt, `Explanation: ${e.explanationVi}`]) });
export const unitItem = (u: { id: string; title: string; objectives: string[]; approved: boolean; activities: Array<{ id: string; kind: string; title: string }> }): RefItem => ({
  ref: `curriculum:${u.id}`, kind: "curriculum", trust: trustOf(u.approved), title: u.title, text: lines([u.title, ...u.objectives.slice(0, 4).map((o) => `- ${o}`), ...u.activities.slice(0, 10).map((a) => `Activity (${a.kind}): ${a.title}`)]),
});

const NEEDS: Record<TaskId, { goals?: true; concept?: true; mistakes?: number }> = {
  explain_vocabulary: {}, generate_examples: {}, writing_feedback: {}, roleplay_turn: {}, explain_dictation: {},
  explain_grammar: { concept: true, mistakes: 2 }, explain_answer: { mistakes: 2 }, suggest_practice: { goals: true, mistakes: 3 },
};
/** The learner fields one task may use, taken from the existing snapshot (learnerContext.ts v2). There is no second learner profile. */
export function learnerPart(task: TaskId, l: LearnerContext | null, about: { conceptId?: string | null; lexemeRef?: string | null } = {}): LearnerPart {
  if (!l) return {};
  const need = NEEDS[task], out: LearnerPart = {};
  if (need.goals) out.goals = { minutesPerDay: l.goals.minutesPerDay, targetDate: l.goals.targetDate };
  const g = about.conceptId ? l.grammar.find((x) => x.conceptId === about.conceptId) : undefined;
  if (need.concept && g) out.concept = { level: g.level, completed: g.completed };
  if (need.mistakes) {
    const rel = l.mistakes.filter((m) => (about.conceptId && m.conceptId === about.conceptId) || (about.lexemeRef && m.lexemeRef === about.lexemeRef)).slice(0, need.mistakes);
    if (rel.length) out.relatedMistakes = rel.map((m) => ({ given: clip(m.given, 120), expected: clip(m.expected[0] ?? "", 120) }));
  }
  return out;
}
/** Items in priority order. Drafts are left out unless allowed; an item that does not fit is dropped whole and reported, never cut mid-sentence without saying so. */
export function assembleContext(o: { lang: Lang; items: RefItem[]; learner?: LearnerPart; includeDrafts: boolean; maxChars: number }): AssembledContext {
  const items: AssembledContext["items"] = [], dropped: AssembledContext["dropped"] = [], seen = new Set<string>();
  let chars = JSON.stringify(o.learner ?? {}).length;
  for (const it of o.items) {
    if (seen.has(it.ref)) continue;
    seen.add(it.ref);
    if (it.trust === "draft" && !o.includeDrafts) { dropped.push({ ref: it.ref, why: "draft" }); continue; }
    const text = clip(it.text, MAX_ITEM_CHARS), cost = text.length + it.title.length + 60;
    if (chars + cost > o.maxChars) { dropped.push({ ref: it.ref, why: "limit" }); continue; }
    chars += cost;
    items.push({ ...it, text, handle: `R${items.length + 1}` });
  }
  return { lang: o.lang, learner: o.learner ?? {}, items, dropped, chars };
}
