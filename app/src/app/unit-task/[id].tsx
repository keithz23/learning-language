import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { getUnit } from "@/lib/curriculumPacks";
import { markActivity } from "@/lib/curriculumProgress";
import { recordSession } from "@/lib/grammarProgress";
import type { Activity, UnitDetail } from "@/lib/curriculumPack";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

/** Guided speaking or writing task. Nothing is recorded or graded: the learner works through a checklist and judges their own attempt honestly. */
export default function UnitTask() {
  const { id, unit: unitId } = useLocalSearchParams<{ id: string; unit: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [unit, setUnit] = useState<UnitDetail | null | undefined>(undefined);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [model, setModel] = useState(false);
  const [started] = useState(new Date());
  useEffect(() => { void getUnit(String(unitId)).then(setUnit).catch(() => setUnit(null)); }, [unitId]);
  if (state.status !== "ready") return null;
  const a: Activity | undefined = unit?.lessons.flatMap((l) => l.activities).find((x) => x.id === id);
  if (unit === undefined) return <Text style={[s.muted, { padding: 16 }]}>Loading…</Text>;
  if (!unit || !a) return <View style={{ padding: 16 }}><Text style={s.h2}>Task not available</Text><Text style={s.muted}>The unit pack is not installed.</Text></View>;
  const p = a.payload, list = p.checklistVi ?? [];
  const done = async () => {
    await markActivity(state.user, unit.lang, unit, a, "done", `${checked.size}/${list.length} checked`);
    await recordSession(state.user, unit.lang, "grammar", started, (Date.now() - started.getTime()) / 1000).catch(() => {});
    router.back();
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Stack.Screen options={{ title: a.kind === "speaking" ? "Speaking task" : "Writing task" }} />
      <Text style={s.h2}>{a.titleVi}</Text>
      <View style={s.card}><Text style={s.p} selectable>{p.prompt}</Text><Text style={[s.muted, { marginTop: 4 }]}>{p.promptVi}</Text></View>
      <Text style={s.muted}>{a.kind === "speaking" ? "Say your answer out loud, then check yourself against the list. The app does not record or grade this task." : "Write your answer on paper or in a notes app, then check yourself against the list. The app does not grade free writing."}</Text>
      <Text style={s.section}>Check yourself</Text>
      {list.map((t, i) => (
        <Pressable key={i} accessibilityRole="checkbox" accessibilityState={{ checked: checked.has(i) }} accessibilityLabel={t}
          onPress={() => setChecked((o) => { const n = new Set(o); n.has(i) ? n.delete(i) : n.add(i); return n; })} style={[s.card, { minHeight: 48, flexDirection: "row", alignItems: "center" }]}>
          <Text style={s.p}>{checked.has(i) ? "☑ " : "☐ "}{t}</Text>
        </Pressable>
      ))}
      <Button kind="plain" label={model ? "Hide model answers" : "Show model answers"} onPress={() => setModel(!model)} />
      {model ? <View style={s.card}>{(p.modelExamples ?? []).map((m, i) => <Text key={i} style={s.p} selectable>{m}</Text>)}<Text style={[s.muted, { marginTop: 4 }]}>These are examples, not the only correct answers.</Text></View> : null}
      <Button label="I finished this task" onPress={() => void done()} />
    </ScrollView>
  );
}
