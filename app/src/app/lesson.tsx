import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";
import { checkSpelling, EN_LEVELS, EnLevel, exerciseFor, Lesson, LessonItem, LessonSource, planLesson } from "@/lib/learn";
import { completeLesson, LessonResult, setLastLesson } from "@/lib/lessons";
import { evidenceText, lessonItems } from "@/lib/learningPack";
import { getSavedByRef, setNote } from "@/lib/decks";
import { prefsFor } from "@/lib/logic";

type Phase = "loading" | "empty" | "preview" | "learn" | "recall" | "summary" | "done" | "error";
const LESSON_SIZE = 10;

export default function LessonScreen() {
  const { c, s } = useUi();
  const router = useRouter();
  const { state, settings } = useApp();
  const q = useLocalSearchParams<{ kind: string; level?: string; ids?: string; pack?: string; lesson?: string; title?: string }>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const [i, setI] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [knew, setKnew] = useState<Record<string, boolean>>({});
  const [add, setAdd] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<LessonResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const startedAt = useRef(new Date());
  const lang = settings?.mode ?? "en";

  const load = useCallback(async () => {
    if (state.status !== "ready") return;
    setPhase("loading"); setI(0); setKnew({}); setNotes({}); setResult(null);
    try {
      let source: LessonSource;
      let origin = "";
      const ev: Record<string, string> = {};
      let count = LESSON_SIZE;
      if (q.kind === "level" && (EN_LEVELS as readonly string[]).includes(q.level ?? "")) source = { kind: "level", level: q.level as EnLevel };
      else if (q.kind === "picks") { source = { kind: "ids", ids: (q.ids ?? "").split(",").filter(Boolean).slice(0, 20), origin: "Words you picked" }; count = 20; }
      else if (q.kind === "pack") {
        const p = state.learning.find((x) => x.manifest.packId === q.pack);
        if (!p) throw new Error("This learning pack is no longer installed.");
        const r = await lessonItems(p.db, state.content, q.lesson ?? "");
        for (const it of r.items) ev[it.lexemeId] = evidenceText(it);
        origin = q.title ?? "Approved lesson";
        source = { kind: "ids", ids: r.items.map((x) => x.lexemeId), origin };
        count = 20;
      } else throw new Error("Unknown lesson.");
      const l = await planLesson(state.content, state.user, { lang, source, count });
      setLesson(l); setEvidence(ev);
      setAdd(Object.fromEntries(l.items.map((x) => [x.lexemeId, true])));
      startedAt.current = new Date();
      setPhase(l.items.length ? "preview" : "empty");
    } catch (e: any) { setErr(String(e?.message ?? e)); setPhase("error"); }
  }, [state, q.kind, q.level, q.ids, q.pack, q.lesson, q.title, lang]);
  useEffect(() => { void load(); }, [load]);

  if (state.status !== "ready" || !settings) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  const items = lesson?.items ?? [];
  const item = items[i];
  const finish = async () => {
    try {
      const keep = items.filter((x) => add[x.lexemeId]).map((x) => x.lexemeId);
      const r = await completeLesson(state.content, state.user, { lang, keep, packId: state.pack.packId, startedAt: startedAt.current, now: new Date() });
      for (const [id, text] of Object.entries(notes)) {
        if (!text.trim() || !keep.includes(id)) continue;
        const sw = await getSavedByRef(state.user, lang, id);
        if (sw && !sw.note) await setNote(state.user, sw.id, text); // never overwrite a note the learner already wrote
      }
      if (q.kind === "level" && q.level) await setLastLesson(state.user, lang, { kind: "level", level: q.level });
      else if (q.kind === "picks") await setLastLesson(state.user, lang, { kind: "picks" });
      setResult(r); setPhase("done");
    } catch (e: any) { setErr(String(e?.message ?? e)); }
  };

  const Body = ({ children }: { children: React.ReactNode }) => <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
  if (phase === "loading") return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (phase === "error") return <Body><Text style={s.h1}>Lesson unavailable</Text><Text style={s.err}>{err}</Text><Button label="Back" onPress={() => router.back()} /></Body>;
  if (phase === "empty") {
    const next = q.kind === "level" ? EN_LEVELS[EN_LEVELS.indexOf(q.level as EnLevel) + 1] : undefined;
    return <Body>
      <Text style={s.h1}>Nothing new here</Text>
      <Text style={s.p}>{q.kind === "level" ? `You have saved every word at level ${q.level}.` : "All of these words are already saved."}</Text>
      {next ? <Button label={`Try level ${next}`} onPress={() => router.replace({ pathname: "/lesson", params: { kind: "level", level: next } } as any)} /> : null}
      <Button kind="plain" label="Back" onPress={() => router.back()} />
    </Body>;
  }

  const card = (it: LessonItem, reveal: boolean) => (
    <View style={s.card}>
      <Text style={{ fontSize: 40, fontWeight: "700", color: c.text }} accessibilityRole="header">{it.lemma}</Text>
      {reveal && it.readings.length ? <Text style={[s.h2, { marginTop: 4 }]}>{it.readings.join("  ")}</Text> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 8 }}>
        {it.pos ? <Chip text={it.pos} /> : null}
        {it.level ? <Chip text={`${it.level.scale} ${it.level.label}`} /> : null}
      </View>
      {reveal ? (
        it.glosses.length || it.definitions.length ? (
          <View>
            {it.glosses.length ? <Text style={[s.p, { marginTop: 8 }]}>{it.glosses.join("; ")}</Text> : null}
            {it.definitions.length ? (
              <View style={{ marginTop: 8 }} accessible accessibilityLabel={`English definition: ${it.definitions.join(". ")}`}>
                <Text style={s.muted}>English definition</Text>
                {it.definitions.map((d, k) => <Text key={k} style={s.p}>{it.definitions.length > 1 ? `${k + 1}. ` : ""}{d}</Text>)}
              </View>
            ) : null}
          </View>
        ) : <Text style={[s.muted, { marginTop: 8 }]}>The dictionary has no definition for this word yet, so none is shown. Add your own note below.</Text>
      ) : null}
    </View>
  );

  if (phase === "preview") return (
    <Body>
      <Text style={s.h1}>{q.kind === "pack" ? q.title : `${items.length} new ${items.length === 1 ? "word" : "words"}`}</Text>
      <Text style={s.muted}>{lesson!.orderNote}</Text>
      {items.map((it) => (
        <View key={it.lexemeId} style={s.row}>
          <Text style={s.lemma}>{it.lemma}{it.readings[0] ? `  ${it.readings[0]}` : ""}</Text>
          <Text style={s.muted}>{[it.pos, it.level ? `${it.level.scale} ${it.level.label}` : null, it.glosses[0] ?? it.definitions[0]].filter(Boolean).join(" · ") || "No definition in the dictionary yet"}</Text>
          {evidence[it.lexemeId] ? <Text style={s.muted}>{evidence[it.lexemeId]}</Text> : null}
        </View>
      ))}
      <Button label="Start lesson" onPress={() => { setI(0); setPhase("learn"); }} />
      <Button kind="plain" label="Not now" onPress={() => router.back()} />
    </Body>
  );

  if (phase === "learn" && item) return (
    <Body>
      <Text style={s.muted}>Learn · {i + 1} of {items.length}</Text>
      {card(item, true)}
      <TextInput style={[s.input, { marginTop: 12 }]} value={notes[item.lexemeId] ?? ""} onChangeText={(t) => setNotes({ ...notes, [item.lexemeId]: t })}
        placeholder="Your own note (optional)" placeholderTextColor={c.muted} accessibilityLabel="Your own note" maxLength={500} />
      <Button label={i + 1 < items.length ? "Next word" : "Start recall"} onPress={() => { if (i + 1 < items.length) setI(i + 1); else { setI(0); setPhase("recall"); } }} />
      {i > 0 ? <Button kind="plain" label="Previous word" onPress={() => setI(i - 1)} /> : null}
    </Body>
  );

  if (phase === "recall" && item) return <Recall key={item.lexemeId} item={item} index={i} total={items.length}
    onAnswer={(ok) => { setKnew((k) => ({ ...k, [item.lexemeId]: ok })); if (i + 1 < items.length) setI(i + 1); else setPhase("summary"); }} />;

  if (phase === "summary") {
    const n = items.filter((x) => add[x.lexemeId]).length;
    const right = items.filter((x) => knew[x.lexemeId]).length;
    return (
      <Body>
        <Text style={s.h1}>Recall: {right} of {items.length}</Text>
        <Text style={s.muted}>Choose which words go into your deck. Added words become flashcards and are scheduled by the normal review system. Words you switch off are not saved.</Text>
        {items.map((it) => (
          <Pressable key={it.lexemeId} accessibilityRole="checkbox" accessibilityState={{ checked: !!add[it.lexemeId] }}
            accessibilityLabel={`${it.lemma}, ${knew[it.lexemeId] ? "recalled" : "not recalled"}`} onPress={() => setAdd({ ...add, [it.lexemeId]: !add[it.lexemeId] })}
            style={[s.row, { flexDirection: "row", alignItems: "center", minHeight: 52 }]}>
            <Text style={{ fontSize: 22, width: 32, color: c.primary }}>{add[it.lexemeId] ? "☑" : "☐"}</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.lemma}>{it.lemma}</Text>
              <Text style={s.muted}>{knew[it.lexemeId] ? "Recalled" : "Not recalled"}</Text>
            </View>
          </Pressable>
        ))}
        {err ? <Text style={s.err}>{err}</Text> : null}
        <Button label={n ? `Add ${n} ${n === 1 ? "word" : "words"} and finish` : "Finish without adding"} onPress={finish} />
      </Body>
    );
  }

  const newToday = prefsFor(settings, lang).newPerDay;
  return (
    <Body>
      <Text style={s.h1}>Lesson complete</Text>
      <View style={s.card}>
        <Text style={s.h2}>{result?.added ?? 0} added to your deck</Text>
        {result && result.alreadySaved ? <Text style={s.muted}>{result.alreadySaved} were already saved (no duplicate cards)</Text> : null}
        {result && result.unavailable ? <Text style={s.muted}>{result.unavailable} could not be found in the dictionary and were skipped</Text> : null}
        <Text style={[s.muted, { marginTop: 6 }]}>New cards appear in Study up to your daily limit ({newToday} new per day for this language); the rest follow on later days.</Text>
      </View>
      <Button label="Review now" onPress={() => router.replace({ pathname: "/review", params: { deck: "all" } } as any)} />
      {q.kind !== "pack" ? <Button kind="plain" label="Another lesson" onPress={() => void load()} /> : null}
      <Button kind="plain" label="Done" onPress={() => router.back()} />
    </Body>
  );
}

function Recall({ item, index, total, onAnswer }: { item: LessonItem; index: number; total: number; onAnswer: (ok: boolean) => void }) {
  const { c, s } = useUi();
  const [shown, setShown] = useState(false);
  const [typed, setTyped] = useState("");
  const kind = useMemo(() => exerciseFor(item), [item]);
  const ok = checkSpelling(typed, item.lemma);
  return (
    <ScrollView style={s.screen} keyboardShouldPersistTaps="handled">
      <Text style={s.muted}>Recall · {index + 1} of {total}</Text>
      {kind === "reveal" ? (
        <>
          <View style={s.card}>
            <Text style={{ fontSize: 40, fontWeight: "700", color: c.text }}>{item.lemma}</Text>
            <Text style={[s.muted, { marginTop: 8 }]}>What does it mean, and how is it said?</Text>
            {shown ? <>{item.readings.length ? <Text style={[s.h2, { marginTop: 8 }]}>{item.readings.join("  ")}</Text> : null}{item.glosses.length ? <Text style={[s.p, { marginTop: 4 }]}>{item.glosses.join("; ")}</Text> : null}{item.definitions.length ? <View style={{ marginTop: 4 }} accessible accessibilityLabel={`English definition: ${item.definitions.join(". ")}`}><Text style={s.muted}>English definition</Text>{item.definitions.map((d, k) => <Text key={k} style={s.p}>{item.definitions.length > 1 ? `${k + 1}. ` : ""}{d}</Text>)}</View> : null}{!item.glosses.length && !item.definitions.length ? <Text style={[s.muted, { marginTop: 4 }]}>No definition in the dictionary yet.</Text> : null}</> : null}
          </View>
          {!shown ? <Button label="Show answer" onPress={() => setShown(true)} /> : <>
            <Button label="I knew it" onPress={() => onAnswer(true)} />
            <Button kind="plain" label="Not yet" onPress={() => onAnswer(false)} />
          </>}
        </>
      ) : (
        <>
          <View style={s.card}>
            <Text style={s.h2}>Spell the word</Text>
            <Text style={[s.muted, { marginTop: 6 }]}>{[item.pos, item.level ? `${item.level.scale} ${item.level.label}` : null, `${[...item.lemma].length} letters`].filter(Boolean).join(" · ")}</Text>
            {shown ? <Text style={{ fontSize: 28, fontWeight: "700", color: ok ? c.primary : c.danger, marginTop: 10 }}>{item.lemma}</Text> : null}
          </View>
          {!shown ? <>
            <TextInput style={[s.input, { marginTop: 12 }]} value={typed} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Type the word"
              placeholder="Type the word you just learned" placeholderTextColor={c.muted} returnKeyType="done" onSubmitEditing={() => setShown(true)} />
            <Button label="Check" onPress={() => setShown(true)} />
          </> : <>
            <Text style={[s.p, { marginTop: 8 }]}>{ok ? "Correct." : typed.trim() ? "Not quite. The word is shown above." : "The word is shown above."}</Text>
            <Button label="Next" onPress={() => onAnswer(ok)} />
          </>}
        </>
      )}
    </ScrollView>
  );
}
