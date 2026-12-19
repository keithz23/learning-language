import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Pressable, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useApp } from "@/lib/AppContext";
import { deleteText, getText, ReaderText, splitSentences } from "@/lib/reader";
import { forget } from "@/lib/readingState";
import { forgetListening } from "@/lib/listening";
import { removeRecordingFile } from "@/lib/audio/platform";
import { LookupSheet } from "@/components/LookupSheet";
import { ParaText, ReadPara, ReadSentence, ReaderControls, SentenceSheet, useReaderData, useReaderPrefs } from "@/components/Reader";
import { useProgress } from "@/components/useProgress";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

export default function TextScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [text, setText] = useState<ReaderText | null | undefined>(undefined);
  const [term, setTerm] = useState<string | null>(null);
  const [selWord, setSelWord] = useState<string | null>(null);
  const [selSentence, setSelSentence] = useState<string | null>(null);
  const [sentence, setSentence] = useState<ReadSentence | null>(null);
  const [showControls, setShowControls] = useState(false);
  const list = useRef<FlatList<ReadPara>>(null);
  const { prefs, update } = useReaderPrefs();
  useEffect(() => {
    if (state.status !== "ready") return;
    void getText(state.user, String(id)).then(setText);
  }, [id, state]);
  // Units are paragraphs (blank lines are dropped but kept as spacing by the paragraph margin).
  const paras = useMemo<ReadPara[]>(() => (text ? text.body.split("\n").filter((l) => l.trim()).map((p, i) => ({ key: String(i), start: i, sentences: splitSentences(p).map((t) => ({ text: t })) })) : []), [text]);
  const starts = useMemo(() => paras.map((p) => p.start), [paras]);
  const prog = useProgress("text", text?.id, text?.language_code, starts, paras.length);
  const data = useReaderData(paras, text?.language_code ?? "en", prefs.highlight);
  if (state.status !== "ready" || text === undefined || (text && (!data.tokens || prog.startAt === null)))
    return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (text === null) return <View style={s.screen}><Text style={s.h1}>Text not found</Text></View>;
  const remove = () =>
    Alert.alert("Delete this text?", "Saved words and flashcards are not affected.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void forget(state.user, "text", text.id).then(() => forgetListening(state.user, "text", text.id, removeRecordingFile)).then(() => deleteText(state.user, text.id)).then(() => router.back()) },
    ]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: text.title, headerBackTitle: "Read", headerRight: () => (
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
          <View>
            {showControls ? <ReaderControls prefs={prefs} update={update} lang={text.language_code} /> : null}
            <Button label="Learn words from this text" onPress={() => router.push({ pathname: "/text-words", params: { id: text.id } } as any)} />
          </View>
        }
        ListFooterComponent={<Button label="Delete text" kind="plain" onPress={remove} />}
        renderItem={({ item, index }) => (
          <ParaText para={item} pi={index} tokens={data.tokens![index]} states={data.states} lang={text.language_code} prefs={prefs} selWord={selWord} selSentence={selSentence}
            onWord={(wid, t) => { setSelWord(wid); setTerm(t); }} onSentence={(sid, sent) => { setSelSentence(sid); setSentence(sent); }} />
        )}
        extraData={[data.states, prefs, selWord, selSentence]}
      />
      <LookupSheet context={{ kind: "text", id: text.id }} term={term} lang={text.language_code} onChanged={data.refresh} onClose={() => { setTerm(null); setSelWord(null); }} />
      <SentenceSheet sentence={sentence} source="text" onClose={() => { setSentence(null); setSelSentence(null); }} />
    </View>
  );
}
