import React, { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { getUnit } from "@/lib/curriculumPacks";
import { findExercise } from "@/lib/grammarPacks";
import { listConcepts } from "@/lib/grammarPacks";
import { recordAssessment } from "@/lib/curriculumProgress";
import { recordAttempt, recordSession } from "@/lib/grammarProgress";
import type { Exercise, KnownMistake } from "@/lib/exerciseEngine";
import type { UnitDetail } from "@/lib/curriculumPack";
import { ExercisePlayer } from "@/components/ExercisePlayer";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

type Q = { ex: Exercise; mistakes: KnownMistake[]; conceptId: string };
/** Unit check: the unit's own grammar exercises through the same exercise engine and attempt history as lessons. Self-check prompts are listed, never scored. */
export default function UnitAssess() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [unit, setUnit] = useState<UnitDetail | null | undefined>(undefined);
  const [qs, setQs] = useState<Q[] | null>(null);
  const [missing, setMissing] = useState(0);
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const [i, setI] = useState(0);
  const results = useRef<Array<{ concept: string; ok: boolean }>>([]);
  const [done, setDone] = useState<{ pct: number; passed: boolean; weak: string[] } | null>(null);
  const started = useRef(new Date());
  useEffect(() => {
    void (async () => {
      const u = await getUnit(String(id)).catch(() => null);
      setUnit(u);
      if (!u) return;
      const out: Q[] = []; let miss = 0;
      for (const it of u.assessment.items) if (it.kind === "exercise" && it.exerciseId) {
        const f = await findExercise(it.exerciseId).catch(() => null);
        if (f) out.push({ ex: f.exercise, mistakes: f.mistakes, conceptId: f.conceptId }); else miss++;
      }
      setQs(out); setMissing(miss);
      setTitles(new Map((await listConcepts(u.lang).catch(() => [])).map((x) => [x.id, x.title])));
    })();
  }, [id]);
  if (state.status !== "ready") return null;
  if (unit === undefined || (unit && qs === null)) return <Text style={[s.muted, { padding: 16 }]}>Loading…</Text>;
  if (!unit) return <View style={{ padding: 16 }}><Text style={s.h2}>Unit not available</Text></View>;
  if (!qs || qs.length < 3) return (
    <View style={{ padding: 16 }}>
      <Text style={s.h2}>The unit check needs its grammar pack</Text>
      <Text style={s.muted}>{missing} of its questions are in a grammar pack that is not installed. Install the grammar pack, then come back. Nothing was recorded.</Text>
      <Button label="Open content packs" onPress={() => router.replace("/packs" as any)} />
    </View>
  );
  const finish = async () => {
    const r = results.current;
    const correct = r.filter((x) => x.ok).length;
    const weak = [...new Set(r.filter((x) => !x.ok).map((x) => x.concept))];
    const res = await recordAssessment(state.user, unit.lang, unit, correct, r.length, unit.assessment.passPct, weak);
    await recordSession(state.user, unit.lang, "grammar", started.current, (Date.now() - started.current.getTime()) / 1000).catch(() => {});
    setDone({ ...res, weak });
  };
  if (done) {
    const selfChecks = unit.assessment.items.filter((x) => x.kind === "self-check");
    return (
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Stack.Screen options={{ title: "Unit check result" }} />
        <Text style={s.h1} accessibilityRole="header">{done.passed ? "Passed" : "Not passed yet"}: {done.pct}%</Text>
        <Text style={s.muted}>Pass mark {unit.assessment.passPct}%. {done.passed ? "This shows the questions were answered well today; grammar review keeps it fresh." : "That is fine: review the points below and retake it whenever you like."}</Text>
        {done.weak.length ? <View style={s.card}><Text style={s.section}>Review these</Text>{done.weak.map((w) => <Button key={w} kind="plain" label={`Review: ${titles.get(w) ?? "grammar"}`} onPress={() => router.push({ pathname: "/grammar/[id]", params: { id: w, mode: "review" } } as any)} />)}</View> : null}
        {selfChecks.length ? <View style={s.card}><Text style={s.section}>Check yourself (not scored)</Text>{selfChecks.map((x) => <Text key={x.ord} style={s.p}>☐ {x.promptVi}</Text>)}</View> : null}
        <Button label="Back to the unit" onPress={() => router.back()} />
      </ScrollView>
    );
  }
  const q = qs[i];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `Unit check ${i + 1}/${qs.length}`, gestureEnabled: false }} />
      {missing ? <Text style={s.muted}>{missing} question(s) are unavailable because their pack is not installed; the score uses the rest.</Text> : null}
      <ExercisePlayer key={q.ex.id + ":" + i} ex={q.ex} mistakes={q.mistakes} last={i === qs.length - 1}
        onAnswered={(o) => { results.current[i] = { concept: q.conceptId, ok: o.correct }; void recordAttempt(state.user, { kind: "grammar", sourceId: q.conceptId, key: q.ex.id, lang: unit.lang, conceptId: q.conceptId, type: q.ex.type, prompt: q.ex.prompt, outcome: o }).catch(() => {}); }}
        onNext={() => { if (i === qs.length - 1) void finish(); else setI(i + 1); }} />
    </ScrollView>
  );
}
