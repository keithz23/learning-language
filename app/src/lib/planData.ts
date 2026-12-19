// Gathers the evidence the daily plan needs from what is already on this device (no new analytics store) and builds today's plan.
import type { SQLiteDatabase } from "expo-sqlite";
import { deckStudyCounts } from "./cards.ts";
import { reviewsToday } from "./stats.ts";
import { startOfLocalDay, type Settings, prefsFor } from "./logic.ts";
import { masteryAll, dueConcepts } from "./grammarProgress.ts";
import { nextConcept, type ConceptSummary } from "./grammarPack.ts";
import { summarize } from "./mistakes.ts";
import { stateMap } from "./readingState.ts";
import { listeningMap } from "./listening.ts";
import { statusOf, type ReadState } from "./library.ts";
import { buildPlan, parsePlanPrefs, prefRows, type CurEvidence, type LangEvidence, type Plan, type PlanPrefs } from "./plan.ts";

type Lang = "en" | "zh";
export type PassageRef = { id: string; title: string; lang: Lang; packId?: string };

export async function loadPlanPrefs(db: SQLiteDatabase): Promise<PlanPrefs> {
  const rows = await db.getAllAsync<{ key: string; value: string }>("SELECT key, value FROM setting WHERE key LIKE 'plan\\_%' ESCAPE '\\'");
  return parsePlanPrefs(Object.fromEntries(rows.map((r) => [r.key, r.value])));
}
export async function savePlanPrefs(db: SQLiteDatabase, patch: Partial<PlanPrefs>): Promise<void> {
  for (const [key, value] of prefRows(patch)) {
    if (value === null) await db.runAsync("DELETE FROM setting WHERE key = ?", [key]);
    else await db.runAsync("INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, value]);
  }
}

/** Evidence for one language. `passages` and `concepts` come from the installed packs (the caller loads them once). */
export async function languageEvidence(user: SQLiteDatabase, lang: Lang, o: { settings: Settings; now: Date; passages: PassageRef[]; concepts: ConceptSummary[]; curriculum?: (lang: Lang) => Promise<CurEvidence | null> }): Promise<LangEvidence> {
  const { settings, now } = o;
  const dayStart = startOfLocalDay(now), prefs = prefsFor(settings, lang);
  const [counts, today, sessions, mastery, due, mist, read, listen] = await Promise.all([
    deckStudyCounts(user, { lang, now, dayStart, newLimit: prefs.newPerDay }),
    reviewsToday(user, lang, dayStart),
    user.getAllAsync<{ activity: string; n: number }>("SELECT activity, COUNT(*) AS n FROM study_session WHERE language_code = ? AND started_at_utc >= ? GROUP BY activity", [lang, dayStart.toISOString()]),
    masteryAll(user, lang, now),
    dueConcepts(user, lang, now, 5),
    summarize(user, lang),
    stateMap(user, lang),
    listeningMap(user, lang),
  ]);
  const act = (a: string) => sessions.find((x) => x.activity === a)?.n ?? 0;
  const concepts = o.concepts.filter((c) => c.lang === lang);
  const progress = new Map(concepts.map((c) => { const m = mastery.get(c.id); return [c.id, { opened: !!m && (m.completed || m.answers > 0 || m.level !== "not-started"), completed: !!m?.completed }]; }));
  const nx = nextConcept(concepts, progress);
  const title = (id: string) => concepts.find((c) => c.id === id)?.title ?? "Grammar";
  const mine = o.passages.filter((p) => p.lang === lang);
  const st = (kind: "pack", id: string, m: Map<string, ReadState>) => m.get(`${kind}:${id}`);
  const inProgress = (m: Map<string, ReadState>) => mine.find((p) => { const s = st("pack", p.id, m); return s && statusOf(s) === "inProgress"; });
  const readNext = inProgress(read) ?? mine.find((p) => !st("pack", p.id, read));
  const listenNext = inProgress(listen) ?? mine.find((p) => !st("pack", p.id, listen));
  const heard = mine.find((p) => { const s = st("pack", p.id, listen); return s && (s.completedAt || s.position > 0); });
  return {
    lang, dueCards: counts.total.due, newAllowed: counts.total.fresh, reviewsToday: today, dailyGoal: prefs.dailyGoal,
    dueGrammar: due.map((d) => ({ id: d.conceptId, title: title(d.conceptId) })),
    nextGrammar: nx.next ? { id: nx.next.id, title: nx.next.title, minutes: nx.next.estMinutes, continuing: nx.continuing } : null, grammarBlocked: nx.blocked,
    openMistakes: mist.open, repeatedMistakes: mist.repeated,
    reading: readNext ? { id: readNext.id, title: readNext.title, pack: readNext.packId, continuing: !!inProgress(read) && inProgress(read)!.id === readNext.id } : null,
    listening: listenNext ? { id: listenNext.id, title: listenNext.title, pack: listenNext.packId, continuing: !!inProgress(listen) && inProgress(listen)!.id === listenNext.id } : null,
    dictationReady: heard ? { id: heard.id, title: heard.title, pack: heard.packId } : null,
    curriculum: o.curriculum ? await o.curriculum(lang).catch(() => null) : null,
    done: { vocab: today, grammar: act("grammar"), reading: act("reading"), listening: act("listening"), dictation: act("dictation"), mistakes: act("mistakes"), newWords: act("lesson") },
  };
}
export async function todaysPlan(user: SQLiteDatabase, o: { settings: Settings; now: Date; passages: PassageRef[]; concepts: ConceptSummary[]; prefs?: PlanPrefs; curriculum?: (lang: Lang) => Promise<CurEvidence | null> }): Promise<{ plan: Plan; prefs: PlanPrefs }> {
  const prefs = o.prefs ?? (await loadPlanPrefs(user));
  const langs = ((prefs.langs === "both" ? ["en", "zh"] : [prefs.langs]) as Lang[]).filter((l) => !prefs.paused[l]);
  const evidence = await Promise.all(langs.map((l) => languageEvidence(user, l, o)));
  return { plan: buildPlan(prefs, evidence, o.now), prefs };
}
