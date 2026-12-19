import React, { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";
import { getText } from "@/lib/reader";
import { extractVocabulary, VocabItem } from "@/lib/textlearn";
import { hydrate, LessonItem } from "@/lib/learn";

const MAX_PICKS = 20;
type Row = LessonItem & { count: number };

/** Words from a saved text that are in the dictionary and not saved yet. Pick some and start a guided lesson. */
export default function TextWords() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [stats, setStats] = useState({ total: 0, unknown: 0 });
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const t = await getText(state.user, String(id));
      if (!t) return setRows([]);
      setTitle(t.title);
      const v = await extractVocabulary(state.content, state.user, t.body, t.language_code, { limit: 100 });
      const items = await hydrate(state.content, v.items.map((x: VocabItem) => x.lexemeId), "Your text");
      const cnt = new Map(v.items.map((x) => [x.lexemeId, x.count]));
      const out = items.map((x) => ({ ...x, count: cnt.get(x.lexemeId) ?? 1 }));
      setRows(out); setStats({ total: v.totalWords, unknown: v.unknownWords });
      setPicked(out.slice(0, 10).map((x) => x.lexemeId));
    })();
  }, [state, id]);
  if (state.status !== "ready" || rows === null) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : p.length < MAX_PICKS ? [...p, k] : p));
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "Words in this text" }} />
      <FlatList data={rows} keyExtractor={(r) => r.lexemeId} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        ListHeaderComponent={<View>
          <Text style={s.h2}>{title}</Text>
          <Text style={s.muted}>{rows.length ? `${rows.length} new dictionary words, most frequent first. ${stats.unknown} of ${stats.total} words in the text are not in the offline dictionary (English matches headwords exactly; inflected forms like "went" are not matched).` : ""}</Text>
        </View>}
        ListEmptyComponent={<View style={s.card}><Text style={s.h2}>No new words found</Text><Text style={[s.muted, { marginTop: 4 }]}>Every dictionary word in this text is already saved, or none matched the offline dictionary.</Text></View>}
        renderItem={({ item }) => {
          const on = picked.includes(item.lexemeId);
          return (
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${item.lemma}, appears ${item.count} ${item.count === 1 ? "time" : "times"}`} onPress={() => toggle(item.lexemeId)}
              style={[s.row, { flexDirection: "row", alignItems: "center", minHeight: 56 }]}>
              <Text style={{ fontSize: 22, width: 34, color: c.primary }}>{on ? "☑" : "☐"}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.lemma}>{item.lemma}{item.readings[0] ? `  ${item.readings[0]}` : ""}</Text>
                <Text style={s.muted} numberOfLines={2}>{[item.pos, item.level ? `${item.level.scale} ${item.level.label}` : null, `×${item.count}`, item.glosses.slice(0, 2).join("; ")].filter(Boolean).join(" · ")}</Text>
              </View>
            </Pressable>
          );
        }}
        ListFooterComponent={rows.length ? <Button label={picked.length ? `Learn ${picked.length} ${picked.length === 1 ? "word" : "words"}` : "Pick words to learn"} disabled={!picked.length}
          onPress={() => router.push({ pathname: "/lesson", params: { kind: "picks", ids: picked.join(",") } } as any)} /> : null} />
    </View>
  );
}
