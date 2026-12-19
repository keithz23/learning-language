import React, { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { listConcepts } from "@/lib/grammarPacks";
import { listPassages } from "@/lib/readingPack";
import { curriculumFor } from "@/lib/pathLoad";
import { loadPlanPrefs, savePlanPrefs, todaysPlan, type PassageRef } from "@/lib/planData";
import { FOCUS_TEXT, SIZE_TEXT, type Focus, type Plan, type PlanPrefs, type Size } from "@/lib/plan";
import { useUi } from "@/lib/theme";
import { Button, Chip, Segmented } from "@/lib/ui";

/** Today's rule-based plan. Every item says why it is there; nothing is carried over from earlier days. */
export function PlanCard() {
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [data, setData] = useState<{ plan: Plan; prefs: PlanPrefs } | null>(null);
  const [edit, setEdit] = useState(false);
  const load = useCallback(async (override?: PlanPrefs) => {
    if (state.status !== "ready" || !settings) return;
    const passages: PassageRef[] = [];
    for (const pk of state.reading) { try { for (const p of await listPassages(pk.db, pk.manifest)) passages.push({ id: p.id, title: p.title, lang: p.lang, packId: p.packId }); } catch { /* skip a damaged pack */ } }
    const concepts = await listConcepts().catch(() => []);
    setData(await todaysPlan(state.user, { settings, now: new Date(), passages, concepts, prefs: override, curriculum: (l) => curriculumFor(state.user, l, state.reading) }));
  }, [state, settings]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!data) return null;
  const { plan, prefs } = data;
  const set = async (patch: Partial<PlanPrefs>) => { if (state.status !== "ready") return; await savePlanPrefs(state.user, patch); await load({ ...prefs, ...patch }); };
  const open = (t: Plan["items"][number]["target"]) => router.push({ pathname: t.path, params: t.params } as any);
  return (
    <View style={s.card}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={s.h2} accessibilityRole="header">Today's plan</Text>
        <Text style={s.muted}>{plan.minutes} of {plan.budget} min</Text>
      </View>
      {plan.items.length === 0 ? <Text style={[s.muted, { marginTop: 6 }]}>Nothing is scheduled. {plan.notes[0] ?? "You are all caught up."}</Text> : null}
      {plan.items.map((it) => (
        <Pressable key={it.id} accessibilityRole="button" accessibilityLabel={`${it.done ? "Done: " : ""}${it.title}, about ${it.minutes} minutes. ${it.reason}`} onPress={() => open(it.target)}
          style={[s.row, { minHeight: 56, opacity: it.done ? 0.6 : 1 }]}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
            <Chip text={it.lang === "en" ? "EN" : "中文"} /><Chip text={`${it.minutes} min`} />{it.done ? <Chip text="Done today" /> : null}
          </View>
          <Text style={s.p}>{it.title}</Text>
          <Text style={s.muted}>{it.reason}</Text>
        </Pressable>
      ))}
      {plan.extra.length ? <Text style={[s.muted, { marginTop: 8 }]}>If you have more time: {plan.extra.map((x) => x.title).join(" · ")}</Text> : null}
      {plan.notes.map((n, i) => <Text key={i} style={[s.muted, { marginTop: 6 }]}>{n}</Text>)}
      <Text style={[s.muted, { marginTop: 8 }]}>The plan is rebuilt each day from your own activity. Missed items do not pile up.</Text>
      <Button kind="plain" label="Open my learning path" onPress={() => router.push("/path" as any)} />
      <Button kind="plain" label={edit ? "Hide plan settings" : "Plan settings"} onPress={() => setEdit(!edit)} />
      {edit ? (
        <View>
          <Text style={s.section}>Session length</Text>
          <Segmented<Size> label="Session length" value={prefs.size} onChange={(v) => void set({ size: v })} options={(["short", "normal", "extended"] as Size[]).map((v) => ({ value: v, label: SIZE_TEXT[v].replace(/ \(.*\)/, "") }))} />
          <Text style={s.muted}>{SIZE_TEXT[prefs.size]}</Text>
          <Text style={s.section}>Languages</Text>
          <Segmented<PlanPrefs["langs"]> label="Languages" value={prefs.langs} onChange={(v) => void set({ langs: v })} options={[{ value: "both", label: "Both" }, { value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
          {prefs.langs === "both" ? (
            <>
              <Text style={s.section}>Do first when priorities are equal</Text>
              <Segmented<"en" | "zh"> label="Language first" value={prefs.first} onChange={(v) => void set({ first: v })} options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
            </>
          ) : null}
          <Button kind="plain" label="Goals: minutes, priorities, pause, target date" onPress={() => router.push("/goals" as any)} />
          <Text style={s.section}>Focus</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {(Object.keys(FOCUS_TEXT) as Focus[]).map((f) => (
              <Pressable key={f} accessibilityRole="button" accessibilityLabel={`Focus ${FOCUS_TEXT[f]}`} accessibilityState={{ selected: prefs.focus === f }} onPress={() => void set({ focus: f })}
                style={[s.chip, { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 }, prefs.focus === f && { backgroundColor: c.sel, borderWidth: 1, borderColor: c.primary }]}>
                <Text style={[s.chipText, { fontSize: 15 }, prefs.focus === f && { color: c.primary, fontWeight: "600" }]}>{FOCUS_TEXT[f]}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}
