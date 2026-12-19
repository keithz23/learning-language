import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { dismiss, listMistakes, restore, SKILLS, SKILL_TEXT, summarize, type Mistake, type NotebookSummary, type Skill, type Status } from "@/lib/mistakes";
import { findExercise } from "@/lib/grammarPacks";
import { listPassages } from "@/lib/readingPack";
import { recordAttempt, recordSession } from "@/lib/grammarProgress";
import { ExercisePlayer } from "@/components/ExercisePlayer";
import { LookupSheet } from "@/components/LookupSheet";
import type { Exercise, KnownMistake } from "@/lib/exerciseEngine";
import { useUi } from "@/lib/theme";
import { Button, Chip, Segmented } from "@/lib/ui";

const STATUS_TEXT: Record<Status | "any", string> = { open: "Open", resolved: "Resolved", dismissed: "Dismissed", any: "All" };

export default function Notebook() {
  const params = useLocalSearchParams<{ lang?: string }>();
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [lang, setLang] = useState<"en" | "zh">(params.lang === "zh" ? "zh" : params.lang === "en" ? "en" : settings?.mode ?? "en");
  const [skill, setSkill] = useState<Skill | "any">("any");
  const [status, setStatus] = useState<Status | "any">("open");
  const [repeated, setRepeated] = useState(false);
  const [list, setList] = useState<Mistake[] | null>(null);
  const [sum, setSum] = useState<NotebookSummary | null>(null);
  const [retry, setRetry] = useState<{ m: Mistake; ex: Exercise; mistakes: KnownMistake[]; conceptId: string | null } | null>(null);
  const [term, setTerm] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const started = useRef(new Date());
  const load = useCallback(async () => {
    if (state.status !== "ready") return;
    setList(await listMistakes(state.user, { lang, skill: skill === "any" ? undefined : skill, status, repeatedOnly: repeated, limit: 200 }));
    setSum(await summarize(state.user, lang));
  }, [state, lang, skill, status, repeated]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => () => { if (state.status === "ready") void recordSession(state.user, lang, "mistakes", started.current, (Date.now() - started.current.getTime()) / 1000).catch(() => {}); }, [state, lang]);

  const doRetry = async (m: Mistake) => {
    setMsg(null);
    if (m.retry.kind === "exercise") {
      const rt = m.retry;
      if (rt.sourceKind === "reading") {
        // Reading comprehension: open just that question in the quiz (key is "<passage id>:q<ord>").
        const ord = /:q(\d+)$/.exec(rt.exerciseKey)?.[1];
        let packId: string | null = null;
        if (state.status === "ready") for (const pk of state.reading) { try { if ((await listPassages(pk.db, pk.manifest)).some((p) => p.id === rt.sourceId)) { packId = pk.manifest.packId; break; } } catch { /* skip */ } }
        if (!ord || !packId) { setMsg("The reading pack that held this question is not installed. Install it to retry."); return; }
        router.push({ pathname: "/quiz/[id]", params: { id: rt.sourceId, pack: packId, only: ord } } as any);
        return;
      }
      const f = await findExercise(m.retry.exerciseKey);
      if (!f) { setMsg("The lesson pack that held this exercise is not installed. Install it to retry."); return; }
      setRetry({ m, ex: f.exercise, mistakes: f.mistakes, conceptId: f.conceptId });
    } else if (m.retry.kind === "dictation") router.push({ pathname: "/dictation", params: { id: m.retry.sourceId, kind: m.retry.sourceKind } } as any);
    else router.push({ pathname: "/review", params: { deck: "all" } } as any);
  };
  if (state.status !== "ready") return null;
  if (retry) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: "Retry" }} />
        <ExercisePlayer ex={retry.ex} mistakes={retry.mistakes} last
          onAnswered={(o) => void recordAttempt(state.user, { kind: "grammar", sourceId: retry.m.retry.kind === "exercise" ? retry.m.retry.sourceId : "", key: retry.ex.id, lang, conceptId: retry.conceptId, type: retry.ex.type, prompt: retry.ex.prompt, outcome: o }).catch(() => {})}
          onNext={() => { setRetry(null); void load(); }} />
        <Button kind="plain" label="Back to the notebook" onPress={() => { setRetry(null); void load(); }} />
      </ScrollView>
    );
  }
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Stack.Screen options={{ title: "Mistake Notebook" }} />
      <Segmented label="Language" value={lang} onChange={setLang} options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
      <View style={[s.card, { marginTop: 12 }]}>
        <Text style={s.h2}>{sum ? `${sum.open} open` : "…"}{sum && sum.repeated ? ` · ${sum.repeated} repeated` : ""}</Text>
        <Text style={s.muted}>Built from your own answers in grammar, reading, dictation and flashcards. Nothing is guessed about why you made a mistake.</Text>
      </View>
      <Text style={s.section}>Skill</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {(["any", ...SKILLS] as const).map((k) => <Chip2 key={k} label={k === "any" ? "All" : `${SKILL_TEXT[k]}${sum ? ` (${sum.bySkill[k]})` : ""}`} on={skill === k} press={() => setSkill(k)} />)}
      </View>
      <Text style={s.section}>Status</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {(["open", "resolved", "dismissed", "any"] as const).map((k) => <Chip2 key={k} label={STATUS_TEXT[k]} on={status === k} press={() => setStatus(k)} />)}
        <Chip2 label="Repeated only" on={repeated} press={() => setRepeated(!repeated)} />
      </View>
      {msg ? <Text style={[s.muted, { marginTop: 8, color: c.accent }]} accessibilityLiveRegion="polite">{msg}</Text> : null}
      {list === null ? <Text style={s.muted}>Loading…</Text> : list.length === 0 ? (
        <View style={[s.card, { marginTop: 12 }]}><Text style={s.h2}>Nothing here</Text><Text style={[s.muted, { marginTop: 4 }]}>{status === "open" ? "No open mistakes with these filters. Mistakes appear as you practise." : "No mistakes match these filters."}</Text></View>
      ) : list.map((m) => (
        <View key={m.key} style={[s.card, { marginTop: 10 }]}>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            <Chip text={SKILL_TEXT[m.skill]} /><Chip text={m.category} />{m.attempts > 1 ? <Chip text={`Wrong ${m.attempts}×`} /> : null}<Chip text={STATUS_TEXT[m.status]} />
          </View>
          <Text style={[s.p, { marginTop: 4 }]}>{m.prompt}</Text>
          <Text style={[s.muted, { marginTop: 4, color: c.danger }]}>{m.category.startsWith("self-") ? `You judged your own answer: ${m.category === "self-partly" ? "partly right" : "not right"}` : `Your answer: ${m.given || "(blank)"}`}</Text>
          <Text style={[s.muted, { color: c.primary }]}>Expected: {m.expected.join(" / ")}</Text>
          {m.explanation ? <Text style={[s.muted, { marginTop: 4 }]}>{m.explanation}</Text> : null}
          <Text style={[s.muted, { marginTop: 4 }]}>Last wrong: {new Date(m.lastAt).toLocaleDateString()}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
            <Chip2 label="Retry" press={() => void doRetry(m)} />
            {m.conceptId ? <Chip2 label="Lesson" press={() => router.push({ pathname: "/grammar/[id]", params: { id: m.conceptId! } } as any)} /> : null}
            {m.lookup.slice(0, 3).map((w) => <Chip2 key={w} label={`Look up ${w}`} press={() => setTerm(w)} />)}
            {m.status === "dismissed" ? <Chip2 label="Restore" press={() => void restore(state.user, m.key).then(load)} /> : <Chip2 label="Dismiss" press={() => void dismiss(state.user, m.key).then(load)} />}
          </View>
        </View>
      ))}
      <LookupSheet term={term} lang={lang} onClose={() => setTerm(null)} />
    </ScrollView>
  );
}
function Chip2({ label, on, press }: { label: string; on?: boolean; press: () => void }) {
  const { c, s } = useUi();
  return (
    <Pressable onPress={press} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on }}
      style={[s.chip, { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: 12 }, on && { backgroundColor: c.sel, borderWidth: 1, borderColor: c.primary }]}>
      <Text style={[s.chipText, { fontSize: 15 }, on && { color: c.primary, fontWeight: "600" }]}>{label}</Text>
    </Pressable>
  );
}
