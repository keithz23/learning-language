import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useApp } from "@/lib/AppContext";
import { listPassages, passageQuestions, lengthText, passageLevelText, passageParagraphs, passageSource, PackPassage, PassageSource, readingTimeText } from "@/lib/readingPack";
import { LookupSheet } from "@/components/LookupSheet";
import { ParaText, ReadPara, ReadSentence, ReaderControls, SentenceSheet, useReaderData, useReaderPrefs } from "@/components/Reader";
import { useProgress } from "@/components/useProgress";
import { lastQuiz, playable, scoreText, Score } from "@/lib/exercises";
import { Button } from "@/lib/ui";
import { useRouter } from "expo-router";
import { useUi } from "@/lib/theme";

export default function PassageScreen() {
  const { id, pack } = useLocalSearchParams<{ id: string; pack: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const [passage, setPassage] = useState<PackPassage | null | undefined>(undefined);
  const [paras, setParas] = useState<ReadPara[]>([]);
  const [source, setSource] = useState<PassageSource | null>(null);
  const [term, setTerm] = useState<string | null>(null);
  const [selWord, setSelWord] = useState<string | null>(null);
  const [selSentence, setSelSentence] = useState<string | null>(null);
  const [sentence, setSentence] = useState<ReadSentence | null>(null);
  const [showControls, setShowControls] = useState(false);
  const router = useRouter();
  const [nq, setNq] = useState(0);
  const [last, setLast] = useState<Score | null>(null);
  const list = useRef<FlatList<ReadPara>>(null);
  const { prefs, update } = useReaderPrefs();

  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const pk = state.reading.find((r) => r.manifest.packId === pack);
      const p = pk ? (await listPassages(pk.db, pk.manifest)).find((x) => x.id === id) ?? null : null;
      if (!pk || !p) return setPassage(null);
      setParas((await passageParagraphs(pk.db, p.id)).map((sents, i) => ({ key: String(i), start: sents[0].ord, sentences: sents.map((x) => ({ text: x.text + (p.lang === "en" ? " " : ""), translation: x.translation })) })));
      setSource(await passageSource(pk.db, p.id));
      setNq((await passageQuestions(pk.db, p.id)).filter(playable).length);
      setLast(await lastQuiz(state.user, p.id));
      setPassage(p);
    })();
  }, [id, pack, state]);

  const total = useMemo(() => paras.reduce((n, p) => n + p.sentences.length, 0), [paras]);
  const starts = useMemo(() => paras.map((p) => p.start), [paras]);
  const prog = useProgress("pack", passage?.id, passage?.lang, starts, total);
  const data = useReaderData(paras, passage?.lang ?? "en", prefs.highlight);

  if (state.status !== "ready" || passage === undefined || (passage && (!data.tokens || prog.startAt === null)))
    return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (passage === null) return <View style={s.screen}><Text style={s.h1}>Reading not found</Text><Text style={s.muted}>Its reading pack may have been removed.</Text></View>;
  const level = passageLevelText(passage);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "", headerBackTitle: "Read", headerRight: () => (
        <View style={{ flexDirection: "row" }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Text size, spacing and highlighting" accessibilityState={{ expanded: showControls }} onPress={() => setShowControls((v) => !v)} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="text-outline" size={24} color={c.primary} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: prog.bookmarked }} accessibilityLabel={prog.bookmarked ? "Remove from saved" : "Save for later"} onPress={prog.toggleBookmark} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={prog.bookmarked ? "bookmark" : "bookmark-outline"} size={24} color={c.primary} />
          </Pressable>
        </View>) }} />
      <FlatList
        ref={list}
        data={paras}
        keyExtractor={(p) => p.key}
        contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
        initialScrollIndex={prog.startAt ?? 0}
        onScrollToIndexFailed={({ index }) => setTimeout(() => list.current?.scrollToIndex({ index, animated: false }), 100)}
        onViewableItemsChanged={prog.onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        ListHeaderComponent={
          <View style={{ marginBottom: 12 }}>
            <Text style={s.h1} accessibilityRole="header">{passage.title}</Text>
            {passage.titleAlt ? <Text style={s.muted}>{passage.titleAlt}</Text> : null}
            <Text style={s.muted}>{[passage.topicTitle, level, lengthText(passage), readingTimeText(passage.estMinutes)].filter(Boolean).join(" · ")}</Text>
            {showControls ? <View style={{ marginTop: 10 }}><ReaderControls prefs={prefs} update={update} lang={passage.lang} /></View> : null}
          </View>
        }
        ListFooterComponent={
          <View style={{ marginTop: 12 }}>
            {nq ? <Button label={last ? "Answer the questions again" : `Check your understanding (${nq} ${nq === 1 ? "question" : "questions"})`} onPress={() => router.push({ pathname: "/quiz/[id]", params: { id: passage.id, pack } } as any)} /> : null}
            {last ? <Text style={[s.muted, { marginTop: 6 }]}>Last time: {scoreText(last)}</Text> : null}
            <Text style={[s.muted, { marginTop: 10 }]}>
              {passage.reviewedBy.startsWith("UNREVIEWED")
                ? "UNREVIEWED DRAFT for testing: no person has checked the text, translations or questions yet."
                : `Reviewed by ${passage.reviewedBy} on ${passage.reviewedOn}.`}
            </Text>
            {source ? <Text style={s.muted}>{source.attribution} · {source.license}</Text> : null}
          </View>
        }
        renderItem={({ item, index }) => (
          <ParaText para={item} pi={index} tokens={data.tokens![index]} states={data.states} lang={passage.lang} prefs={prefs} selWord={selWord} selSentence={selSentence}
            onWord={(wid, t) => { setSelWord(wid); setTerm(t); }} onSentence={(sid, sent) => { setSelSentence(sid); setSentence(sent); }} />
        )}
        extraData={[data.states, prefs, selWord, selSentence]}
      />
      <LookupSheet context={{ kind: "pack", id: passage.id }} term={term} lang={passage.lang} onChanged={data.refresh} onClose={() => { setTerm(null); setSelWord(null); }} />
      <SentenceSheet sentence={sentence} source="pack" unreviewed={passage.reviewedBy.startsWith("UNREVIEWED")} onClose={() => { setSentence(null); setSelSentence(null); }} />
    </View>
  );
}
