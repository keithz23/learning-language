import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { candidateKeys, deleteText, getText, knownHeadwords, ReaderText, tokenize } from "@/lib/reader";
import { LookupSheet } from "@/components/LookupSheet";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

export default function TextScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [text, setText] = useState<ReaderText | null | undefined>(undefined);
  const [known, setKnown] = useState<Set<string> | null>(null);
  const [term, setTerm] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const t = await getText(state.user, String(id));
      setText(t);
      if (t) setKnown(t.language_code === "zh" ? await knownHeadwords(state.content, candidateKeys(t.body)) : new Set());
    })();
  }, [id, state]);
  const paragraphs = useMemo(
    () => (text && known ? text.body.split("\n").map((p, i) => ({ key: String(i), tokens: tokenize(p, text.language_code, known) })) : []),
    [text, known],
  );
  if (state.status !== "ready" || text === undefined || (text && !known))
    return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (text === null) return <View style={s.screen}><Text style={s.h1}>Text not found</Text></View>;
  const zh = text.language_code === "zh";
  const remove = () =>
    Alert.alert("Delete this text?", "Saved words and flashcards are not affected.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void deleteText(state.user, text.id).then(() => router.back()) },
    ]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: text.title, headerBackTitle: "Read" }} />
      <FlatList
        data={paragraphs}
        keyExtractor={(p) => p.key}
        contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
        ListHeaderComponent={<Button label="Learn words from this text" onPress={() => router.push({ pathname: "/text-words", params: { id: text.id } } as any)} />}
        ListFooterComponent={<Button label="Delete text" kind="plain" onPress={remove} />}
        renderItem={({ item, index }) => (
          <Text style={{ fontSize: zh ? 22 : 19, lineHeight: zh ? 38 : 30, color: c.text, marginBottom: item.tokens.length ? 14 : 8 }}>
            {item.tokens.map((t, i) =>
              t.word ? (
                <Text key={i} onPress={() => { setSel(`${index}:${i}`); setTerm(t.text); }} suppressHighlighting
                  style={sel === `${index}:${i}` ? { backgroundColor: c.chip, color: c.primary } : undefined}>{t.text}</Text>
              ) : t.text,
            )}
          </Text>
        )}
      />
      <LookupSheet term={term} lang={text.language_code} onClose={() => { setTerm(null); setSel(null); }} />
    </View>
  );
}
