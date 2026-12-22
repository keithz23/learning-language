import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { pickPackFiles, clearPackPick } from "@/lib/packPick";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { installGrammarPack, listConcepts, listGrammarPacks } from "@/lib/grammarPacks";
import { nextConcept, unmetPrerequisites, type ConceptSummary } from "@/lib/grammarPack";
import { masteryAll } from "@/lib/grammarProgress";
import { LEVEL_TEXT, type Level } from "@/lib/grammarMastery";
import { useUi } from "@/lib/theme";
import { Button, Chip, Segmented } from "@/lib/ui";

type Row = ConceptSummary & { level: Level; due: boolean; completed: boolean };

export default function GrammarLibrary() {
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [lang, setLang] = useState<"en" | "zh" | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [next, setNext] = useState<{ id: string; continuing: boolean } | null>(null);
  const [packs, setPacks] = useState(0);
  const [issues, setIssues] = useState<string[]>([]);
  const cur = lang ?? settings?.mode ?? "en";
  const load = useCallback(async () => {
    if (state.status !== "ready") return;
    const now = new Date();
    const list = await listConcepts(cur);
    const m = await masteryAll(state.user, cur, now);
    const prog = new Map(list.map((x) => [x.id, { opened: (m.get(x.id)?.level ?? "not-started") !== "not-started" || !!m.get(x.id)?.completed, completed: !!m.get(x.id)?.completed }]));
    const nx = nextConcept(list, prog);
    setNext(nx.next ? { id: nx.next.id, continuing: nx.continuing } : null);
    setRows(list.map((x) => ({ ...x, level: m.get(x.id)?.level ?? "not-started", completed: !!m.get(x.id)?.completed, due: !!m.get(x.id)?.dueAt && m.get(x.id)!.dueAt!.getTime() <= now.getTime() })));
    const lp = listGrammarPacks();
    setPacks(lp.packs.length); setIssues(lp.issues);
  }, [state, cur]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const importPack = async () => {
    setNote(null);
    try {
      const { files } = await pickPackFiles();
      if (!files.length) { setNote("No file was selected. Long-press manifest.json, tap the other file too, then press Select."); return; }
      const m = await installGrammarPack(files);
      setNote(`Installed grammar pack ${m.packId} ${m.packVersion}${m.fixture ? " (PREVIEW: unreviewed drafts, for testing only)" : ""}.`);
      await load();
    } catch (e: any) { setNote(String(e?.message ?? e)); } finally { clearPackPick(); }
  };
  const by = (id: string) => rows?.find((r) => r.id === id);
  const dueRows = (rows ?? []).filter((r) => r.due);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Segmented label="Language" value={cur} onChange={(v) => { setLang(v); setRows(null); }} options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
      <Text style={[s.muted, { marginTop: 8 }]}>Short lessons with Vietnamese explanations. They work fully offline. Levels here are our own Foundation steps, not an official scale.</Text>
      {note ? <Text style={[s.muted, { marginTop: 8 }]} accessibilityLiveRegion="polite">{note}</Text> : null}
      {issues.map((i, k) => <Text key={k} style={s.err}>A grammar pack cannot be used: {i}</Text>)}
      {rows === null ? <Text style={[s.muted, { marginTop: 12 }]}>Loading…</Text> : rows.length === 0 ? (
        <View style={[s.card, { marginTop: 12 }]}>
          <Text style={s.h2}>No grammar lessons installed</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>{packs ? "The installed grammar packs have no lessons for this language." : "Import a grammar pack (manifest.json and grammar.sqlite together) to get lessons."}</Text>
        </View>
      ) : (
        <>
          {next && by(next.id) ? (
            <View style={[s.card, { marginTop: 12 }]}>
              <Text style={s.section}>{next.continuing ? "Continue" : "Next lesson"}</Text>
              <Text style={s.h2}>{by(next.id)!.title}</Text><Text style={s.muted}>{by(next.id)!.titleVi}</Text>
              <Button label={next.continuing ? "Continue lesson" : "Start lesson"} onPress={() => router.push({ pathname: "/grammar/[id]", params: { id: next.id } } as any)} />
            </View>
          ) : null}
          {dueRows.length ? (
            <View style={s.card}>
              <Text style={s.section}>Due for review</Text>
              {dueRows.map((r) => <Button key={r.id} kind="plain" label={`Review: ${r.title}`} onPress={() => router.push({ pathname: "/grammar/[id]", params: { id: r.id, mode: "review" } } as any)} />)}
            </View>
          ) : null}
          <Text style={s.section}>All lessons</Text>
          {rows.map((r) => {
            const unmet = unmetPrerequisites(r, rows, new Map(rows.map((x) => [x.id, { opened: x.level !== "not-started", completed: x.completed }])));
            return (
              <Pressable key={r.id} accessibilityRole="button" accessibilityLabel={`${r.title}. ${LEVEL_TEXT[r.level]}. ${r.levelLabel}.${r.reviewStatus !== "approved" ? " Unreviewed draft." : ""}${unmet.length ? " Builds on " + unmet.map((u) => u.title).join(", ") + "." : ""}`}
                onPress={() => router.push({ pathname: "/grammar/[id]", params: { id: r.id } } as any)} style={[s.card, { minHeight: 64 }]}>
                <Text style={s.h2}>{r.title}</Text><Text style={s.muted}>{r.titleVi}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
                  <Chip text={LEVEL_TEXT[r.level]} /><Chip text={r.levelLabel} />{r.due ? <Chip text="Review due" /> : null}{r.reviewStatus !== "approved" ? <Chip text="UNREVIEWED draft" /> : null}
                </View>
                {unmet.length ? <Text style={[s.muted, { marginTop: 4 }]}>Builds on: {unmet.map((u) => u.title).join(", ")}</Text> : null}
              </Pressable>
            );
          })}
        </>
      )}
      <Button kind="plain" label="Open Mistake Notebook" onPress={() => router.push({ pathname: "/mistakes", params: { lang: cur } } as any)} />
      <Button kind="plain" label="Import a grammar pack" onPress={() => void importPack()} />
    </ScrollView>
  );
}
