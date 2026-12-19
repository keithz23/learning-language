// Daily Learning Plan v2 (Phase 10 slice F): a rule-based, explainable session built only from evidence that already exists on this device
// (due flashcards, due grammar, open mistakes, reading/listening progress). Pure: the caller gathers the evidence (planData.ts) and passes `now`.
// No proficiency scores, no adaptive model, nothing stored: the plan is recomputed each day, so a missed day never piles up as a growing to-do list.
// Phase 12 (adaptive learning, placement, AI personalisation) is NOT part of this.
export type Lang = "en" | "zh";
export type Focus = "balanced" | "vocabulary" | "reading" | "listening" | "grammar";
export type Size = "short" | "normal" | "extended";
export type PlanPrefs = { focus: Focus; langs: Lang | "both"; first: Lang; size: Size };
export const DEFAULT_PLAN: PlanPrefs = { focus: "balanced", langs: "both", first: "en", size: "normal" };
export const BUDGET: Record<Size, number> = { short: 10, normal: 20, extended: 40 };
export const FOCUS_TEXT: Record<Focus, string> = { balanced: "Balanced", vocabulary: "Vocabulary", reading: "Reading", listening: "Listening", grammar: "Grammar" };
export const SIZE_TEXT: Record<Size, string> = { short: "Short (10 min)", normal: "Normal (20 min)", extended: "Extended (40 min)" };
export const SEC_PER_REVIEW = 24, SEC_PER_NEW = 36;

export type Kind = "vocab-review" | "grammar-review" | "mistakes" | "grammar-lesson" | "reading" | "listening" | "dictation" | "vocab-new";
export type Pick = { id: string; title: string; pack?: string };
export type LangEvidence = {
  lang: Lang;
  dueCards: number; newAllowed: number; reviewsToday: number; dailyGoal: number;
  dueGrammar: Pick[]; nextGrammar: (Pick & { minutes: number; continuing: boolean }) | null; grammarBlocked: boolean;
  openMistakes: number; repeatedMistakes: number;
  reading: (Pick & { continuing: boolean }) | null; listening: (Pick & { continuing: boolean }) | null; dictationReady: Pick | null;
  done: { vocab: number; grammar: number; reading: number; listening: number; dictation: number; mistakes: number; newWords: number };
};
export type PlanItem = { id: string; lang: Lang; kind: Kind; title: string; minutes: number; reason: string; target: { path: string; params?: Record<string, string> }; done: boolean };
export type Plan = { items: PlanItem[]; extra: PlanItem[]; budget: number; minutes: number; notes: string[] };

const LANG_NAME: Record<Lang, string> = { en: "English", zh: "Chinese" };
const ROTATION: Kind[] = ["grammar-lesson", "reading", "listening", "vocab-new"];
const FOCUS_KIND: Record<Exclude<Focus, "balanced">, Kind> = { vocabulary: "vocab-new", reading: "reading", listening: "listening", grammar: "grammar-lesson" };
export const dayIndex = (now: Date): number => Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);

function candidates(e: LangEvidence, p: PlanPrefs, share: number, now: Date): { must: PlanItem[]; optional: PlanItem[]; notes: string[] } {
  const L = LANG_NAME[e.lang], notes: string[] = [];
  const id = (k: string) => `${e.lang}:${k}`;
  const must: PlanItem[] = [], optional: PlanItem[] = [];
  const room = Math.max(0, e.dailyGoal - e.reviewsToday);
  const cap = Math.min(e.dueCards, room || 0, Math.floor((share * (p.focus === "vocabulary" ? 0.7 : 0.5) * 60) / SEC_PER_REVIEW) || 0);
  if (e.dueCards > 0 && cap > 0) {
    must.push({ id: id("vocab-review"), lang: e.lang, kind: "vocab-review", title: `${cap} ${L} flashcard review${cap === 1 ? "" : "s"}`, minutes: Math.max(1, Math.ceil((cap * SEC_PER_REVIEW) / 60)),
      reason: e.dueCards > cap ? `${e.dueCards} cards are due; ${cap} fit today's time and goal. The rest stay scheduled; nothing is added to tomorrow.` : `${e.dueCards} card${e.dueCards === 1 ? " is" : "s are"} due now. Reviewing on time keeps them easy to remember.`,
      target: { path: "/review", params: { lang: e.lang } }, done: e.done.vocab >= cap });
    if (e.dueCards > cap * 3) notes.push(`${L}: ${e.dueCards} cards are due and today's plan shows ${cap}. If this keeps happening, lower "new cards per day" in Settings.`);
  } else if (e.dueCards > 0 && room === 0) notes.push(`${L}: daily review goal reached; ${e.dueCards} card${e.dueCards === 1 ? "" : "s"} still due stay scheduled.`);
  e.dueGrammar.slice(0, 2).forEach((g) => must.push({ id: id(`gr-${g.id}`), lang: e.lang, kind: "grammar-review", title: `Review grammar: ${g.title}`, minutes: 4,
    reason: "Its scheduled grammar review is due: a short practice set keeps the pattern fresh.", target: { path: "/grammar/[id]", params: { id: g.id, mode: "review" } }, done: e.done.grammar > 0 }));
  if (e.openMistakes >= 3 || e.repeatedMistakes >= 1)
    must.push({ id: id("mistakes"), lang: e.lang, kind: "mistakes", title: `Retry ${Math.min(5, e.openMistakes)} mistake${Math.min(5, e.openMistakes) === 1 ? "" : "s"}`, minutes: 5,
      reason: e.repeatedMistakes ? `${e.repeatedMistakes} mistake${e.repeatedMistakes === 1 ? " was" : "s were"} wrong more than once and still unresolved.` : `${e.openMistakes} open mistakes in your notebook.`,
      target: { path: "/mistakes", params: { lang: e.lang } }, done: e.done.mistakes > 0 });
  const opt = new Map<Kind, PlanItem>();
  if (e.nextGrammar) opt.set("grammar-lesson", { id: id("grammar-lesson"), lang: e.lang, kind: "grammar-lesson", title: `${e.nextGrammar.continuing ? "Continue" : "New"} grammar lesson: ${e.nextGrammar.title}`, minutes: e.nextGrammar.minutes,
    reason: e.nextGrammar.continuing ? "You started this lesson and have not finished it." : "Next in the grammar sequence; the lessons it builds on are done.", target: { path: "/grammar/[id]", params: { id: e.nextGrammar.id } }, done: e.done.grammar > 0 });
  else if (e.grammarBlocked) notes.push(`${L}: no grammar lesson is ready yet. Finish the lessons already started first.`);
  if (e.reading) opt.set("reading", { id: id("reading"), lang: e.lang, kind: "reading", title: `${e.reading.continuing ? "Continue reading" : "Read"}: ${e.reading.title}`, minutes: 6,
    reason: e.reading.continuing ? "You are part-way through this passage." : "A new passage with vocabulary you can look up and save.", target: { path: "/passage/[id]", params: { id: e.reading.id, pack: e.reading.pack ?? "" } }, done: e.done.reading > 0 });
  if (e.listening) opt.set("listening", { id: id("listening"), lang: e.lang, kind: "listening", title: `${e.listening.continuing ? "Continue listening" : "Listen"}: ${e.listening.title}`, minutes: 5,
    reason: e.listening.continuing ? "Pick up where you stopped." : "Listening to a passage you can read along with.", target: { path: "/listen/[id]", params: { id: e.listening.id, pack: e.listening.pack ?? "", kind: "pack" } }, done: e.done.listening > 0 });
  if (e.dictationReady) opt.set("dictation", { id: id("dictation"), lang: e.lang, kind: "dictation", title: `Dictation: ${e.dictationReady.title}`, minutes: 3,
    reason: "Type what you hear from a passage you have already listened to.", target: { path: "/dictation", params: { id: e.dictationReady.id, pack: e.dictationReady.pack ?? "", kind: "pack" } }, done: e.done.dictation > 0 });
  if (e.newAllowed > 0) {
    const n = Math.min(e.newAllowed, 5);
    opt.set("vocab-new", { id: id("vocab-new"), lang: e.lang, kind: "vocab-new", title: `Learn ${n} new ${L} word${n === 1 ? "" : "s"}`, minutes: Math.max(1, Math.ceil((n * SEC_PER_NEW) / 60)),
      reason: `Your daily limit allows ${e.newAllowed} new word${e.newAllowed === 1 ? "" : "s"} today.`, target: { path: "/discover", params: { lang: e.lang } }, done: e.done.newWords >= n });
  }
  let order: Kind[];
  if (p.focus === "balanced") { const s = dayIndex(now) % ROTATION.length; order = [...ROTATION.slice(s), ...ROTATION.slice(0, s)]; }
  else { const f = FOCUS_KIND[p.focus]; order = [f, ...ROTATION.filter((k) => k !== f)]; }
  for (const k of order) {
    const it = opt.get(k);
    if (it) {
      if (p.focus === "balanced" && k === order[0]) it.reason = `Today's turn in the balanced rotation. ${it.reason}`;
      if (p.focus !== "balanced" && k === order[0]) it.reason = `Your focus is ${FOCUS_TEXT[p.focus].toLowerCase()}. ${it.reason}`;
      optional.push(it);
      if (k === "listening") { const d = opt.get("dictation"); if (d) optional.push(d); }
    }
  }
  if (!optional.length && !must.length) notes.push(`${L}: nothing is due and there is no new item ready. Add words, import a pack, or pick a passage in Read.`);
  return { must, optional, notes };
}

export function buildPlan(prefs: PlanPrefs, evidence: LangEvidence[], now: Date): Plan {
  const budget = BUDGET[prefs.size];
  const langs: Lang[] = prefs.langs === "both" ? [prefs.first, prefs.first === "en" ? "zh" : "en"] : [prefs.langs];
  const items: PlanItem[] = [], extra: PlanItem[] = [], notes: string[] = [];
  let carry = 0;
  langs.forEach((lang, i) => {
    const e = evidence.find((x) => x.lang === lang);
    if (!e) return;
    const share = (prefs.langs === "both" ? (i === 0 ? 0.6 : 0.4) : 1) * budget + carry;
    const c = candidates(e, prefs, share, now);
    notes.push(...c.notes);
    let left = share;
    for (const it of [...c.must, ...c.optional]) {
      if (it.minutes <= left + 0.001) { items.push(it); left -= it.minutes; }
      else if (extra.length < 2 && c.optional.includes(it)) extra.push(it);
    }
    if (!items.some((x) => x.lang === lang) && share >= 3) { const first = c.optional[0] ?? c.must[0]; if (first) { items.push(first); left -= first.minutes; const k = extra.indexOf(first); if (k >= 0) extra.splice(k, 1); } }
    carry = Math.max(0, left);
  });
  return { items, extra, budget, minutes: items.reduce((s, x) => s + x.minutes, 0), notes };
}

// ---- preferences (stored in the existing `setting` table)
const KEYS = { focus: "plan_focus", langs: "plan_langs", first: "plan_first", size: "plan_size" } as const;
const pick = <T extends string>(v: string | undefined, ok: readonly T[], d: T): T => ((ok as readonly string[]).includes(v ?? "") ? (v as T) : d);
export function parsePlanPrefs(kv: Record<string, string>): PlanPrefs {
  return {
    focus: pick(kv[KEYS.focus], ["balanced", "vocabulary", "reading", "listening", "grammar"] as const, DEFAULT_PLAN.focus),
    langs: pick(kv[KEYS.langs], ["en", "zh", "both"] as const, DEFAULT_PLAN.langs),
    first: pick(kv[KEYS.first], ["en", "zh"] as const, DEFAULT_PLAN.first),
    size: pick(kv[KEYS.size], ["short", "normal", "extended"] as const, DEFAULT_PLAN.size),
  };
}
export const planPrefKeys = KEYS;
