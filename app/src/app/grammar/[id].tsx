import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { getConcept } from "@/lib/grammarPacks";
import { provenanceText, type Concept } from "@/lib/grammarPack";
import { Round, score, STAGES, type Exercise, type Outcome, type Stage } from "@/lib/exerciseEngine";
import { finishPractice, masteryFor, openLesson, recordAttempt, recordSession, type PracticeResult } from "@/lib/grammarProgress";
import { LEVEL_TEXT, type Level } from "@/lib/grammarMastery";
import { listPassages, type PackPassage } from "@/lib/readingPack";

import { ExercisePlayer } from "@/components/ExercisePlayer";
import { LookupSheet } from "@/components/LookupSheet";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";

const STAGE_TEXT: Record<Stage, { title: string; hint: string }> = {
  guided: { title: "Guided practice", hint: "Easy first steps with the rule in view." },
  recall: { title: "Active recall", hint: "Now without hints: remember the pattern." },
  application: { title: "Application", hint: "Use it in your own sentences." },
};
type Step = { kind: "context" } | { kind: "explain" } | { kind: "practice"; stage: Stage } | { kind: "review" };
const NAMES = ["Context", "Explanation", "Guided practice", "Active recall", "Application", "Review"];

export default function Lesson() {
  const { id, mode } = useLocalSearchParams<{ id: string; mode?: string }>();
  const reviewMode = mode === "review";
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [concept, setConcept] = useState<Concept | null | undefined>(undefined);
  const [steps, setSteps] = useState<Step[]>([]);
  const [at, setAt] = useState(0);
  const [round, setRound] = useState<Round | null>(null);
  const [, bump] = useState(0);
  const all = useRef<Array<{ correct: boolean; graded: "auto" | "self"; ex: Exercise; outcome: Outcome }>>([]);
  const started = useRef(new Date());
  const [result, setResult] = useState<{ pr: PracticeResult; level: Level; reason: string } | null>(null);
  const [passages, setPassages] = useState<PackPassage[]>([]);
  const [term, setTerm] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const k = await getConcept(String(id));
      setConcept(k);
      if (!k) return;
      const has = (st: Stage) => k.exerciseList.some((e) => e.stage === st);
      setSteps(reviewMode ? [{ kind: "practice", stage: "recall" }, { kind: "review" }] : [{ kind: "context" }, { kind: "explain" }, ...STAGES.filter(has).map((st) => ({ kind: "practice", stage: st }) as Step), { kind: "review" }]);
      await openLesson(state.user, k.lang, k.id, k.key);
      const found: PackPassage[] = [];
      for (const pk of state.reading) { try { found.push(...(await listPassages(pk.db, pk.manifest)).filter((p) => k.passages.includes(p.id))); } catch { /* skip */ } }
      setPassages(found);
    })();
  }, [id, state, reviewMode]);

  const step = steps[at];
  // review mode: a short mixed set (recall + application first, then guided), at most 6
  const itemsFor = useCallback((k: Concept, st: Stage): Exercise[] => (reviewMode ? [...k.exerciseList.filter((e) => e.stage !== "guided"), ...k.exerciseList.filter((e) => e.stage === "guided")].slice(0, 6) : k.exerciseList.filter((e) => e.stage === st)), [reviewMode]);
  useEffect(() => { if (concept && step?.kind === "practice") { setRound(new Round(itemsFor(concept, step.stage))); bump((n) => n + 1); } }, [concept, at, step, itemsFor]);
  useEffect(() => {
    if (!concept || step?.kind !== "review" || result || saving || state.status !== "ready") return;
    setSaving(true);
    void (async () => {
      try {
        // First attempt per exercise only: a retry is practice, and must not inflate the rating or mastery evidence.
        const firstTry = new Map<string, { correct: boolean; graded: "auto" | "self" }>();
        for (const a of all.current) if (!firstTry.has(a.ex.id)) firstTry.set(a.ex.id, { correct: a.correct, graded: a.graded });
        const answers = [...firstTry.values()];
        const pr = await finishPractice(state.user, { lang: concept.lang, conceptId: concept.id, conceptKey: concept.key, answers, lesson: !reviewMode });
        const m = await masteryFor(state.user, concept.lang, concept.id);
        await recordSession(state.user, concept.lang, "grammar", started.current, (Date.now() - started.current.getTime()) / 1000).catch(() => {});
        setResult({ pr, level: m.level, reason: m.reason });
      } catch (e: any) { setErr(String(e?.message ?? e)); }
    })();
  }, [step, concept, result, saving, state, reviewMode]);

  if (state.status !== "ready" || concept === undefined) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (concept === null) return <View style={s.screen}><Text style={s.h1}>Lesson not found</Text><Text style={s.muted}>The grammar pack that held this lesson is no longer installed.</Text></View>;
  const k = concept;
  const mistakes = k.mistakes.map((m) => ({ wrong: m.wrong, tag: m.tag }));
  const next = () => setAt((n) => Math.min(steps.length - 1, n + 1));
  const stepName = (st: Step) => (st.kind === "context" ? NAMES[0] : st.kind === "explain" ? NAMES[1] : st.kind === "review" ? NAMES[5] : STAGE_TEXT[st.stage].title);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: reviewMode ? "Grammar review" : "Grammar lesson" }} />
      <Text style={s.h1} accessibilityRole="header">{k.title}</Text>
      <Text style={s.muted}>{k.titleVi}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 8 }}>
        <Chip text={k.levelLabel} /><Chip text={k.curationLabel} /><Chip text={`${k.estMinutes} min`} />
        {k.reviewStatus !== "approved" ? <Chip text="UNREVIEWED draft" /> : null}
      </View>
      <Text style={[s.muted, { marginTop: 4 }]} accessibilityLabel={`Step ${at + 1} of ${steps.length}: ${step ? stepName(step) : ""}`}>Step {at + 1} of {steps.length} · {step ? stepName(step) : ""}</Text>
      {k.reviewStatus !== "approved" ? <Text style={[s.muted, { marginTop: 4, color: c.accent }]}>{provenanceText(k)}</Text> : null}

      {step?.kind === "context" ? (
        <View style={{ marginTop: 8 }}>
          <Text style={s.section}>Context</Text>
          <View style={s.card}><Text style={[s.p, { fontSize: 19, lineHeight: 30 }]}>{k.context.text}</Text><Text style={[s.muted, { marginTop: 6 }]}>{k.context.vi}</Text></View>
          <Text style={s.section}>What you will learn</Text>
          {k.objectives.map((o, i) => <Text key={i} style={[s.p, { marginBottom: 4 }]}>• {o}</Text>)}
          <Button label="Continue" onPress={next} />
        </View>
      ) : null}

      {step?.kind === "explain" ? (
        <View style={{ marginTop: 8 }}>
          <Text style={s.section}>Explanation</Text>
          <View style={s.card}><Text style={s.p}>{k.summaryVi}</Text>{k.pattern ? <Text style={[s.p, { marginTop: 8, fontWeight: "700" }]} accessibilityLabel={`Pattern: ${k.pattern}`}>{k.pattern}</Text> : null}</View>
          {k.rules.length ? <Text style={s.section}>Rules</Text> : null}
          {k.rules.map((r, i) => <View key={i} style={s.card}><Text style={s.p}>{i + 1}. {r.vi}</Text>{r.pattern ? <Text style={[s.muted, { marginTop: 4 }]}>{r.pattern}</Text> : null}</View>)}
          <Text style={s.section}>Examples</Text>
          {k.examples.map((e, i) => (
            <View key={i} style={[s.card, { borderColor: e.polarity === "negative" ? c.danger : c.line }]}>
              <Text style={[s.muted, { color: e.polarity === "negative" ? c.danger : c.primary, fontWeight: "700" }]}>{e.polarity === "negative" ? "✗ Not correct" : "✓ Correct"}</Text>
              <Text style={[s.p, { fontSize: 18 }]}>{e.text}</Text>
              <Text style={s.muted}>{e.vi}</Text>
              {e.noteVi ? <Text style={[s.muted, { marginTop: 4 }]}>{e.noteVi}</Text> : null}
            </View>
          ))}
          {k.mistakes.length ? <Text style={s.section}>Common mistakes</Text> : null}
          {k.mistakes.map((m, i) => (
            <View key={i} style={s.card}>
              <Text style={[s.p, { color: c.danger }]}>✗ {m.wrong}</Text><Text style={[s.p, { color: c.primary }]}>✓ {m.right}</Text><Text style={[s.muted, { marginTop: 4 }]}>{m.whyVi}</Text>
            </View>
          ))}
          {k.exceptions.length ? <Text style={s.section}>Exceptions</Text> : null}
          {k.exceptions.map((x, i) => <View key={i} style={s.card}><Text style={s.p}>{x.vi}</Text>{x.example ? <Text style={s.muted}>{x.example}</Text> : null}</View>)}
          {k.noteLocal ? <><Text style={s.section}>{k.lang === "zh" ? "Taiwan usage" : "Usage note"}</Text><View style={s.card}><Text style={s.p}>{k.noteLocal}</Text></View></> : null}
          {k.vocab.length ? <>
            <Text style={s.section}>Related words (tap to look up)</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {k.vocab.map((v, i) => (
                <Pressable key={i} accessibilityRole="button" accessibilityLabel={`Look up ${v.surface}`} onPress={() => setTerm(v.surface)} style={[s.chip, { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 }]}><Text style={[s.chipText, { fontSize: 16 }]}>{v.surface}</Text></Pressable>
              ))}
            </View></> : null}
          <Button label="Start practice" onPress={next} />
        </View>
      ) : null}

      {step?.kind === "practice" && round ? (
        <View style={{ marginTop: 8 }}>
          <Text style={s.section}>{reviewMode ? "Review" : STAGE_TEXT[step.stage].title}{round.done ? "" : ` · ${round.index + 1} of ${round.items.length}`}</Text>
          {!reviewMode && !round.done ? <Text style={s.muted}>{STAGE_TEXT[step.stage].hint}</Text> : null}
          {round.current ? (
            <ExercisePlayer key={round.current.id + ":" + round.index + ":" + attempt} ex={round.current} mistakes={mistakes} last={round.index === round.items.length - 1}
              onAnswered={(o) => {
                const ex = round.current!;
                round.results[round.index] = { exercise: ex, outcome: o };
                // Every answer is stored once, in the shared attempt history; the notebook and mastery read it from there.
                void recordAttempt(state.user, { kind: "grammar", sourceId: k.id, key: ex.id, lang: k.lang, conceptId: k.id, type: ex.type, prompt: ex.prompt, outcome: o }).catch((e) => setErr(String(e?.message ?? e)));
                all.current.push({ correct: o.correct, graded: o.graded, ex, outcome: o });
              }}
              onNext={() => { round.next(); bump((n) => n + 1); }} />
          ) : (
            <View style={s.card} accessibilityLiveRegion="polite">
              <Text style={s.h2}>{round.score.correct} of {round.score.total} correct</Text>
              <Text style={[s.muted, { marginTop: 4 }]}>{round.score.correct === round.score.total ? "Every answer was right." : "Practise the ones you missed, or move on. Missed items stay in your Mistake Notebook."}</Text>
              {round.score.correct < round.score.total ? <Button kind="plain" label="Retry the ones I missed" onPress={() => { setRound(round.retry()); setAttempt((n) => n + 1); }} /> : null}
              <Button label={at === steps.length - 1 ? "Finish" : "Continue"} onPress={next} />
            </View>
          )}
        </View>
      ) : null}

      {step?.kind === "review" ? (
        <View style={{ marginTop: 8 }}>
          <Text style={s.section}>Review</Text>
          {err ? <Text style={s.err}>{err}</Text> : null}
          {!result ? <ActivityIndicator color={c.primary} /> : (
            <>
              {(() => {
                const first = new Map<string, { correct: boolean; graded: string }>();
                for (const a of all.current) if (!first.has(a.ex.id)) first.set(a.ex.id, a);
                const sc = score([...first.values()]);
                const wrong = [...first.values()].length ? all.current.filter((a) => !a.correct && a.graded === "auto") : [];
                return (
                  <View style={s.card} accessibilityLiveRegion="polite">
                    <Text style={s.h2}>{reviewMode ? "Review finished" : "Lesson complete"}</Text>
                    <Text style={[s.p, { marginTop: 6 }]}>First-try score: {sc.correct} of {sc.total} ({sc.pct}%)</Text>
                    <Text style={[s.p, { marginTop: 6 }]}>Mastery: {LEVEL_TEXT[result.level]}</Text>
                    <Text style={s.muted}>{result.reason}</Text>
                    <Text style={[s.muted, { marginTop: 6 }]}>{result.pr.rescheduled && result.pr.due ? `Next review: ${result.pr.due.toLocaleDateString()}` : result.pr.rating ? "Extra practice: your review date is unchanged." : "No scheduled review from this set (self-assessed answers do not schedule)."}</Text>
                    <Text style={[s.muted, { marginTop: 6 }]}>Finishing a lesson is not mastery. Mastery needs correct answers over several days.</Text>
                    {wrong.length ? <Text style={[s.muted, { marginTop: 6 }]}>{new Set(wrong.map((w) => w.ex.key)).size} item(s) went to your Mistake Notebook.</Text> : null}
                  </View>
                );
              })()}
              {passages.length ? <><Text style={s.section}>Read or listen with this grammar</Text>
                {passages.map((p) => (
                  <View key={p.id} style={s.card}>
                    <Text style={s.p}>{p.title}</Text>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <View style={{ flex: 1 }}><Button kind="plain" label="Read" onPress={() => router.push({ pathname: "/passage/[id]", params: { id: p.id, pack: p.packId } } as any)} /></View>
                      <View style={{ flex: 1 }}><Button kind="plain" label="Listen" onPress={() => router.push({ pathname: "/listen/[id]", params: { id: p.id, pack: p.packId, kind: "pack" } } as any)} /></View>
                    </View>
                  </View>
                ))}</> : null}
              <Button label="Back to grammar" onPress={() => router.back()} />
              <Button kind="plain" label="Open Mistake Notebook" onPress={() => router.push({ pathname: "/mistakes", params: { lang: k.lang } } as any)} />
            </>
          )}
        </View>
      ) : null}
      <LookupSheet term={term} lang={k.lang} onClose={() => setTerm(null)} />
    </ScrollView>
  );
}
