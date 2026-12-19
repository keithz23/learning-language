import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { listPassages, passageQuestions, PackPassage, ReadingQuestion } from "@/lib/readingPack";
import { Answer, grade, Graded, optionOrder, playable, saveQuizResult, score, scoreText } from "@/lib/exercises";
import { recordAttempt } from "@/lib/grammarProgress";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

const KIND: Record<string, string> = { mcq: "Multiple choice", tf: "True or false", vocab: "Word in context", cloze: "Fill in the blank" };

export default function Quiz() {
  const { id, pack, only } = useLocalSearchParams<{ id: string; pack: string; only?: string }>();
  const onlyOrd = only !== undefined && /^\d+$/.test(String(only)) ? Number(only) : null; // retry of ONE missed question (from the Mistake Notebook)
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [passage, setPassage] = useState<PackPassage | null | undefined>(undefined);
  const [qs, setQs] = useState<ReadingQuestion[]>([]);
  const [at, setAt] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const [typed, setTyped] = useState("");
  const [checked, setChecked] = useState<Graded | null>(null);
  const [done, setDone] = useState<Graded[]>([]);
  const seed = useMemo(() => Math.floor(Math.random() * 1e9), []);
  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const pk = state.reading.find((r) => r.manifest.packId === pack);
      const p = pk ? (await listPassages(pk.db, pk.manifest)).find((x) => x.id === id) ?? null : null;
      if (!pk || !p) return setPassage(null);
      const all = (await passageQuestions(pk.db, p.id)).filter(playable);
      setQs(onlyOrd === null ? all : all.filter((q) => q.ord === onlyOrd));
      setPassage(p);
    })();
  }, [id, pack, state, onlyOrd]);
  if (state.status !== "ready" || passage === undefined) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (passage === null || !qs.length) return <View style={s.screen}><Text style={s.h1}>No questions</Text><Text style={s.muted}>This reading has no comprehension questions.</Text></View>;
  const finished = done.length === qs.length;
  if (finished) {
    const sc = score(done);
    return (
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16 }}>
        <Stack.Screen options={{ title: "Your answers" }} />
        <Text style={s.h1} accessibilityRole="header">{scoreText(sc)}</Text>
        <Text style={s.muted}>This only measures these questions on this reading.</Text>
        {done.map((g, i) => (
          <View key={i} style={[s.card, { marginTop: 12 }]}>
            <Text style={s.section}>{i + 1}. {KIND[g.kind]} · {g.correct ? "Correct" : "Not quite"}</Text>
            <Text style={s.p}>{qs[i].prompt}</Text>
            <Text style={s.muted}>Your answer: {g.given ?? "(none)"}</Text>
            {!g.correct ? <Text style={s.muted}>Expected: {g.expected.join(" / ")}</Text> : null}
            <Text style={[s.p, { marginTop: 4 }]}>{g.explanation}</Text>
          </View>
        ))}
        <Button label="Back to the reading" onPress={() => router.back()} />
        <Button kind="plain" label="Try again" onPress={() => { setDone([]); setAt(0); setPick(null); setTyped(""); setChecked(null); }} />
      </ScrollView>
    );
  }
  const q = qs[at];
  const order = optionOrder(q, seed);
  const canCheck = q.kind === "cloze" ? typed.trim().length > 0 : pick !== null;
  const check = () => {
    const g = grade(q, q.kind === "cloze" ? { text: typed } : ({ choice: pick! } as Answer), passage.lang);
    setChecked(g);
    // Every answer goes into the shared attempt history, so a wrong one appears in the Mistake Notebook (nothing else is stored).
    void recordAttempt(state.user, { kind: "reading", sourceId: passage.id, key: `${passage.id}:q${q.ord}`, lang: passage.lang, type: q.kind === "cloze" ? "fill" : "mcq", prompt: q.prompt,
      lexemeRef: q.lexemeRef, outcome: { correct: g.correct, graded: "auto", given: g.given ?? "", expected: g.expected, category: g.correct ? "correct" : g.given ? "incorrect" : "blank", explanationVi: g.explanation, checklistVi: null } }).catch(() => {});
  };
  const next = async () => {
    const all = [...done, checked!];
    setDone(all); setPick(null); setTyped(""); setChecked(null);
    if (all.length === qs.length && onlyOrd === null) await saveQuizResult(state.user, passage.id, passage.lang, score(all)); // a one-question retry never replaces the passage's quiz result
    else setAt(at + 1);
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `Question ${at + 1} of ${qs.length}` }} />
      <Text style={s.section}>{KIND[q.kind]}</Text>
      <Text style={[s.h2, { lineHeight: 26 }]} accessibilityRole="header">{q.prompt}</Text>
      {q.kind === "cloze" ? (
        <TextInput style={[s.input, { marginTop: 12 }]} value={typed} onChangeText={setTyped} editable={!checked} autoCapitalize="none" autoCorrect={false}
          accessibilityLabel="Your answer" placeholder="Type the missing word" placeholderTextColor={c.muted} />
      ) : (
        <View style={{ marginTop: 8 }}>
          {order.map((i) => {
            const ch = q.choices[i], on = pick === i;
            const shows = checked ? (ch.correct ? "correct" : on ? "wrong" : null) : null;
            return (
              <Pressable key={i} disabled={!!checked} onPress={() => setPick(i)} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: !!checked }}
                accessibilityLabel={`${ch.text}${shows === "correct" ? ", correct answer" : shows === "wrong" ? ", your answer, not correct" : ""}`}
                style={[s.card, { minHeight: 52, justifyContent: "center", marginBottom: 8 }, on && { borderColor: c.primary, borderWidth: 2 }, shows === "correct" && { backgroundColor: c.sel }]}>
                <Text style={s.p}>{ch.text}{shows === "correct" ? "  ✓" : shows === "wrong" ? "  ✗" : ""}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {checked ? (
        <View style={[s.card, { marginTop: 8 }]} accessibilityLiveRegion="polite">
          <Text style={[s.h2, { color: checked.correct ? c.primary : c.danger }]}>{checked.correct ? "Correct" : "Not quite"}</Text>
          {!checked.correct ? <Text style={s.p}>Expected: {checked.expected.join(" / ")}</Text> : null}
          <Text style={[s.p, { marginTop: 4 }]}>{checked.explanation}</Text>
        </View>
      ) : null}
      {checked ? <Button label={at + 1 === qs.length ? "See results" : "Next question"} onPress={() => void next()} /> : <Button label="Check answer" disabled={!canCheck} onPress={check} />}
    </ScrollView>
  );
}
