import React, { useCallback, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { getUnit } from "@/lib/curriculumPacks";
import { activityTarget, unitProgress, unitProvenance, type Activity, type UnitDetail, type UnitProgress } from "@/lib/curriculumPack";
import { assessmentSummaries, clearMark, loadSignals, markActivity, skipUnit, weakConceptIds } from "@/lib/curriculumProgress";
import { passagePackMap } from "@/lib/pathLoad";
import { listConcepts } from "@/lib/grammarPacks";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";

const KIND_TEXT: Record<Activity["kind"], string> = { vocab: "Words", grammar: "Grammar", reading: "Reading", listening: "Listening", dictation: "Dictation", speaking: "Speaking", writing: "Writing" };

export default function UnitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [unit, setUnit] = useState<UnitDetail | null | undefined>(undefined);
  const [prog, setProg] = useState<UnitProgress | null>(null);
  const [marked, setMarked] = useState<Set<string>>(new Set()); // activities the learner marked by hand (can be undone)
  const [packs, setPacks] = useState<Map<string, string>>(new Map());
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const load = useCallback(async () => {
    if (state.status !== "ready" || !id) return;
    const u = await getUnit(String(id)).catch(() => null);
    setUnit(u);
    if (!u) return;
    const now = new Date();
    const [sig, asm, weak, pm, cs] = await Promise.all([loadSignals(state.user, u.lang, now), assessmentSummaries(state.user, u.lang), weakConceptIds(state.user, u.lang, now), passagePackMap(state.reading), listConcepts(u.lang).catch(() => [])]);
    setProg(unitProgress(u, sig, asm.get(u.id), weak));
    setMarked(new Set(sig.explicit.keys()));
    setPacks(pm); setTitles(new Map(cs.map((x) => [x.id, x.title])));
  }, [state, id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status !== "ready") return null;
  if (unit === undefined) return <Text style={[s.muted, { padding: 16 }]}>Loading…</Text>;
  if (unit === null) return <View style={{ padding: 16 }}><Text style={s.h2}>Unit not available</Text><Text style={s.muted}>The pack that held this unit is not installed any more. Your progress is kept; install the pack again to continue.</Text></View>;
  const mark = async (a: Activity, st: "done" | "skipped") => { await markActivity(state.user, unit.lang, unit, a, st); await load(); };
  const open = (a: Activity) => { const t = activityTarget(a, unit.id, { passagePack: (p) => packs.get(p) }); router.push({ pathname: t.path, params: t.params } as any); };
  const skipAll = () => Alert.alert("Skip the rest of this unit?", "Everything not done yet is marked as skipped, so the path moves on. Skipping is not mastery: grammar review and the unit check still work, and you can undo any skipped activity later.", [
    { text: "Cancel", style: "cancel" }, { text: "Skip the rest", onPress: () => void (async () => { await skipUnit(state.user, unit.lang, unit, prog!.states); await load(); })() }]);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Stack.Screen options={{ title: unit.title }} />
      <Text style={s.h1} accessibilityRole="header">{unit.title}</Text><Text style={s.muted}>{unit.titleVi}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
        <Chip text={unit.levelLabel} /><Chip text={`${unit.estMinutes} min`} />{unit.reviewStatus !== "approved" ? <Chip text="UNREVIEWED draft" /> : null}
        {prog ? <Chip text={prog.status === "passed" ? "Check passed" : prog.completed ? "Activities done" : `${prog.done + prog.skipped}/${prog.total} done`} /> : null}
      </View>
      {unit.reviewStatus !== "approved" ? <Text style={[s.muted, { marginTop: 6 }]}>{unitProvenance(unit)}</Text> : null}
      <Text style={s.section}>What you will be able to do</Text>
      {unit.objectives.map((o, i) => <Text key={i} style={s.p}>• {o}</Text>)}
      {unit.noteLocal ? <View style={s.card}><Text style={s.section}>Taiwan usage note</Text><Text style={s.p}>{unit.noteLocal}</Text></View> : null}
      {prog && prog.weakConcepts.length ? (
        <View style={s.card}>
          <Text style={s.section}>Needs review</Text>
          <Text style={s.muted}>Finishing the activities is not the same as mastering them. These grammar points need another look:</Text>
          {prog.weakConcepts.map((w) => <Button key={w} kind="plain" label={`Review: ${titles.get(w) ?? "grammar"}`} onPress={() => router.push({ pathname: "/grammar/[id]", params: { id: w, mode: "review" } } as any)} />)}
        </View>
      ) : null}
      {unit.lessons.map((l) => (
        <View key={l.id}>
          <Text style={s.section}>{l.title} · {l.titleVi}</Text>
          {l.activities.map((a) => {
            const st = prog?.states.get(a.id) ?? "todo";
            return (
              <View key={a.id} style={[s.card, { opacity: st === "todo" ? 1 : 0.8 }]}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}><Chip text={KIND_TEXT[a.kind]} /><Chip text={`${a.estMinutes} min`} />{st !== "todo" ? <Chip text={st === "done" ? "Done" : "Skipped"} /> : null}</View>
                <Text style={[s.p, { marginTop: 4 }]}>{a.titleVi}</Text>
                {a.kind === "vocab" ? <Text style={s.muted}>{a.words.map((w) => w.surface).join(" · ")}</Text> : null}
                <Button label={st === "todo" ? "Open" : "Open again"} onPress={() => open(a)} />
                {st === "todo" ? (
                  <View style={{ flexDirection: "row" }}>
                    <Button kind="plain" label="Mark done" onPress={() => void mark(a, "done")} />
                    <Button kind="plain" label="I know this: skip" onPress={() => void mark(a, "skipped")} />
                  </View>
                ) : marked.has(a.id) ? <Button kind="plain" label="Undo mark" onPress={() => void (async () => { await clearMark(state.user, unit.lang, a.id); await load(); })()} /> : null}
              </View>
            );
          })}
        </View>
      ))}
      <Text style={s.section}>Unit check</Text>
      <View style={s.card}>
        <Text style={s.p}>{unit.assessment.items.filter((i) => i.kind === "exercise").length} questions from this unit's grammar. Pass mark {unit.assessment.passPct}%. You can retake it any time.</Text>
        {unit.criteria.map((x, i) => <Text key={i} style={s.muted}>• {x}</Text>)}
        {prog && prog.assessment.attempts ? <Text style={[s.muted, { marginTop: 4 }]}>Attempts: {prog.assessment.attempts} · best {prog.assessment.bestPct}% · last {prog.assessment.lastPct}%{prog.assessment.passed ? " · passed" : ""}</Text> : null}
        <Button label={prog?.assessment.attempts ? "Retake the unit check" : "Take the unit check"} onPress={() => router.push({ pathname: "/unit-assess/[id]", params: { id: unit.id } } as any)} />
      </View>
      {prog && !prog.completed ? <Button kind="plain" label="I already know this unit: skip the rest" onPress={skipAll} /> : null}
    </ScrollView>
  );
}
