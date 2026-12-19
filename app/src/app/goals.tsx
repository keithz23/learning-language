import React, { useCallback, useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { loadPlanPrefs, savePlanPrefs } from "@/lib/planData";
import { BUDGET, DEFAULT_PLAN, MAX_MINUTES, MIN_MINUTES, validDate, type Lang, type PlanPrefs } from "@/lib/plan";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";

const NAME: Record<Lang, string> = { en: "English", zh: "繁體中文" };
const MINUTES = [10, 20, 30, 45, 60];
/** Goal settings: per-language priority, daily minutes, pause, optional target date. The plan is rebuilt from these every day; nothing is promised. */
export default function Goals() {
  const { state } = useApp();
  const { c, s } = useUi();
  const [p, setP] = useState<PlanPrefs>(DEFAULT_PLAN);
  const [err, setErr] = useState<string | null>(null);
  const [dates, setDates] = useState<Record<Lang, string>>({ en: "", zh: "" });
  const load = useCallback(async () => { if (state.status !== "ready") return; const x = await loadPlanPrefs(state.user); setP(x); setDates({ en: x.target.en ?? "", zh: x.target.zh ?? "" }); }, [state]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status !== "ready") return null;
  const save = async (patch: Partial<PlanPrefs>) => { setErr(null); try { await savePlanPrefs(state.user, patch); await load(); } catch (e: any) { setErr(String(e?.message ?? e)); } };
  const minutes = p.minutes ?? BUDGET[p.size];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      <Text style={s.muted}>Each language has its own goal. Today's plan is rebuilt every morning from these settings and from your own activity; missed days never pile up. Dates and times are planning aids, not promises.</Text>
      {err ? <Text style={s.err} accessibilityLiveRegion="polite">{err}</Text> : null}
      <Text style={s.section}>Minutes per day</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {MINUTES.map((m) => <Button key={m} kind={minutes === m && p.minutes !== null ? "primary" : "plain"} label={`${m}`} onPress={() => void save({ minutes: m })} />)}
      </View>
      <Text style={s.muted}>{p.minutes === null ? `Using the ${p.size} preset (${BUDGET[p.size]} min).` : `Custom: ${p.minutes} min (allowed ${MIN_MINUTES}-${MAX_MINUTES}).`}</Text>
      {p.minutes !== null ? <Button kind="plain" label="Use the Short/Normal/Extended preset instead" onPress={() => void save({ minutes: null })} /> : null}
      <Text style={s.section}>Follow the learning path</Text>
      <Segmented<"on" | "off"> label="Follow path" value={p.path ? "on" : "off"} onChange={(v) => void save({ path: v === "on" })} options={[{ value: "on", label: "On: unit activities first" }, { value: "off", label: "Off: free practice" }]} />
      {(["en", "zh"] as Lang[]).map((l) => (
        <View key={l} style={s.card}>
          <Text style={s.h2}>{NAME[l]}</Text>
          <Text style={s.section}>Priority ({p.weights[l]} of 9)</Text>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Button kind="plain" label="Lower" onPress={() => void save({ weights: { ...p.weights, [l]: Math.max(1, p.weights[l] - 1) } })} />
            <Text style={[s.p, { minWidth: 28, textAlign: "center" }]}>{p.weights[l]}</Text>
            <Button kind="plain" label="Higher" onPress={() => void save({ weights: { ...p.weights, [l]: Math.min(9, p.weights[l] + 1) } })} />
          </View>
          <Text style={s.muted}>When both languages are active, your minutes are shared in proportion to the priorities. Equal numbers split the time evenly.</Text>
          <Segmented<"active" | "paused"> label={`${NAME[l]} status`} value={p.paused[l] ? "paused" : "active"} onChange={(v) => void save({ paused: { ...p.paused, [l]: v === "paused" } })} options={[{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }]} />
          <Text style={s.muted}>Pausing leaves it out of the plan. Your progress and review schedules are kept.</Text>
          <Text style={s.section}>Target date (optional)</Text>
          <TextInput value={dates[l]} onChangeText={(t) => setDates((o) => ({ ...o, [l]: t }))} placeholder="YYYY-MM-DD" accessibilityLabel={`${NAME[l]} target date`} autoCapitalize="none" keyboardType="numbers-and-punctuation"
            style={[s.input, { minHeight: 48 }]} placeholderTextColor={c.muted} />
          <View style={{ flexDirection: "row" }}>
            <Button kind="plain" label="Save date" onPress={() => { const v = dates[l].trim(); void save({ target: { ...p.target, [l]: v === "" ? null : (validDate(v) ?? v) } as any }); }} />
            {p.target[l] ? <Button kind="plain" label="Clear" onPress={() => void save({ target: { ...p.target, [l]: null } })} /> : null}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
