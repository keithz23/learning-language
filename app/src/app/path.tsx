import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { loadPath } from "@/lib/pathLoad";
import { unmetUnitPrerequisites, unitProvenance, type UnitProgress } from "@/lib/curriculumPack";
import type { PathView } from "@/lib/curriculumData";
import { useUi } from "@/lib/theme";
import { Button, Chip, Segmented } from "@/lib/ui";

const STATUS_TEXT: Record<UnitProgress["status"], string> = { "not-started": "Not started", "in-progress": "In progress", completed: "Activities done", passed: "Assessment passed" };

/** The learner's path for one language: where they are, every level and unit, prerequisites, weak concepts. Completed is shown apart from passed (mastery). */
export default function PathScreen() {
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [lang, setLang] = useState<"en" | "zh" | null>(null);
  const [view, setView] = useState<PathView | null>(null);
  const cur = lang ?? settings?.mode ?? "en";
  const load = useCallback(async () => { if (state.status === "ready") setView(await loadPath(state.user, cur)); }, [state, cur]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const open = (id: string) => router.push({ pathname: "/unit/[id]", params: { id } } as any);
  const status = new Map((view?.units ?? []).filter((u) => u.progress).map((u) => [u.summary.id, u.progress!.status] as const));
  const summaries = (view?.units ?? []).map((u) => u.summary);
  const levels = [...new Map(summaries.map((u) => [u.levelKey, u])).values()].sort((a, b) => a.levelOrder - b.levelOrder);
  const pos = view?.position;
  const curUnit = pos?.current && view?.units.find((u) => u.summary.id === pos.current!.id);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Segmented label="Language" value={cur} onChange={(v) => { setLang(v); setView(null); }} options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
      <Text style={[s.muted, { marginTop: 8 }]}>Your path is a sequence of small units. Each combines words, grammar, reading, listening, dictation, speaking and writing, and ends with a short check. Levels are our own Foundation steps, not an official scale. Everything works offline.</Text>
      {view === null ? <Text style={[s.muted, { marginTop: 12 }]}>Loading…</Text> : summaries.length === 0 ? (
        <View style={[s.card, { marginTop: 12 }]}>
          <Text style={s.h2}>No curriculum installed for this language</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>Import a curriculum pack (manifest.json and curriculum.sqlite together) in Content packs. You can still use grammar, reading and flashcards without one.</Text>
          <Button label="Open content packs" onPress={() => router.push("/packs" as any)} />
        </View>
      ) : (
        <>
          {view.missing.length ? <Text style={s.err}>Some units cannot be read and are hidden from progress: {view.missing.join(", ")}.</Text> : null}
          {curUnit && curUnit.progress ? (
            <View style={[s.card, { marginTop: 12 }]}>
              <Text style={s.section}>{pos!.continuing ? "Continue" : "Next unit"}</Text>
              <Text style={s.h2}>{curUnit.summary.title}</Text><Text style={s.muted}>{curUnit.summary.titleVi}</Text>
              <Text style={[s.muted, { marginTop: 4 }]}>{curUnit.progress.done + curUnit.progress.skipped} of {curUnit.progress.total} activities · about {curUnit.progress.minutesLeft} min left</Text>
              {curUnit.progress.next ? <Text style={[s.p, { marginTop: 4 }]}>Next: {curUnit.progress.next.titleVi}</Text> : <Text style={[s.p, { marginTop: 4 }]}>All activities done. Take the unit check to see how well it stuck.</Text>}
              <Button label={curUnit.progress.next ? "Continue" : "Open unit"} onPress={() => open(curUnit.summary.id)} />
            </View>
          ) : pos?.finished ? (
            <View style={[s.card, { marginTop: 12 }]}><Text style={s.h2}>You finished every installed unit</Text><Text style={s.muted}>Keep practising in Grammar, Read and flashcards, or import more units.</Text></View>
          ) : pos?.blocked ? (
            <View style={[s.card, { marginTop: 12 }]}><Text style={s.h2}>The next unit needs earlier units</Text><Text style={s.muted}>Finish or skip the units that are already started.</Text></View>
          ) : null}
          {levels.map((lv) => (
            <View key={lv.levelKey}>
              <Text style={s.section}>{lv.levelLabel} · {lv.levelTitleVi}</Text>
              {view.units.filter((u) => u.summary.levelKey === lv.levelKey).map((u) => {
                const p = u.progress, unmet = unmetUnitPrerequisites(u.summary, summaries, status);
                return (
                  <Pressable key={u.summary.id} accessibilityRole="button"
                    accessibilityLabel={`${u.summary.title}. ${p ? STATUS_TEXT[p.status] : "Unavailable"}.${u.summary.reviewStatus !== "approved" ? " Unreviewed draft." : ""}${unmet.length ? " Builds on " + unmet.map((x) => x.title).join(", ") + "." : ""}`}
                    onPress={() => open(u.summary.id)} style={[s.card, { minHeight: 64 }]}>
                    <Text style={s.h2}>{u.summary.title}</Text><Text style={s.muted}>{u.summary.titleVi}</Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
                      <Chip text={p ? STATUS_TEXT[p.status] : "Unavailable"} /><Chip text={`${u.summary.estMinutes} min`} />
                      {p && p.skipped ? <Chip text={`${p.skipped} skipped`} /> : null}
                      {p && p.weakConcepts.length ? <Chip text="Needs review" /> : null}
                      {u.summary.reviewStatus !== "approved" ? <Chip text="UNREVIEWED draft" /> : null}
                    </View>
                    {unmet.length ? <Text style={[s.muted, { marginTop: 4 }]}>Builds on: {unmet.map((x) => x.title).join(", ")}</Text> : null}
                    {u.summary.reviewStatus !== "approved" ? <Text style={[s.muted, { marginTop: 2 }]}>{unitProvenance(u.summary)}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </>
      )}
      <Button kind="plain" label="Goal and daily plan settings" onPress={() => router.push("/goals" as any)} />
      <Button kind="plain" label="Content packs" onPress={() => router.push("/packs" as any)} />
    </ScrollView>
  );
}
