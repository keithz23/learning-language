import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { Hit, search } from "@/lib/contentDb";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";

export function SearchScreen({ initialQuery = "" }: { initialQuery?: string }) {
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (state.status !== "ready") return;
    const my = ++seq.current;
    if (!q.trim()) { setHits(null); return; }
    const t = setTimeout(async () => {
      try {
        const r = await search(state.content, q);
        // current learning language first, stable otherwise
        const m = settings?.mode;
        const sorted = [...r].sort((a, b) => Number(b.lang === m) - Number(a.lang === m));
        if (my === seq.current) setHits(sorted);
      } catch { if (my === seq.current) setHits([]); }
    }, 150);
    return () => clearTimeout(t);
  }, [q, state, settings?.mode]);

  if (state.status === "loading") return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (state.status === "error") return <View style={s.screen}><Text style={s.h1}>Something went wrong</Text><Text style={s.err}>{state.message}</Text></View>;
  if (state.status === "needs-import")
    return (
      <View style={s.screen}>
        <Text style={s.h1}>Dictionary unavailable</Text>
        <Text style={s.p}>The built-in dictionary could not be installed. Open Settings to reset it or import a pack file.</Text>
        <Button label="Open Settings" onPress={() => router.push("/settings")} />
      </View>
    );
  return (
    <View style={s.screen}>
      <TextInput style={s.input} value={q} onChangeText={setQ} placeholder="English, 繁體中文 or pinyin (ping2 guo3)" placeholderTextColor={c.muted}
        autoCapitalize="none" autoCorrect={false} accessibilityLabel="Search" returnKeyType="search" />
      <FlatList
        data={hits ?? []}
        keyExtractor={(h) => h.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={hits != null ? <Text style={[s.muted, { marginTop: 24 }]}>No exact match. Search finds a headword, a variant or numbered pinyin.</Text> : (
          <View style={{ marginTop: 16 }}>
            <Text style={s.h2}>Not sure what to search?</Text>
            <Text style={[s.muted, { marginTop: 4 }]}>{settings?.mode === "en" ? "Search an English word, or a Chinese word, character or pinyin like ping2 guo3." : "Search a character or word, pinyin with tone numbers (ping2 guo3), or an English word to find Chinese entries."}</Text>
            <Button label={settings?.mode === "en" ? "Browse words by level" : "Browse and pick words"} onPress={() => router.push("/discover" as any)} />
          </View>
        )}
        renderItem={({ item }) => (
          <Pressable style={s.row} accessibilityLabel={`Result ${item.lemma}`} onPress={() => router.push({ pathname: "/word/[id]", params: { id: item.id } })}>
            <Text style={s.lemma}>{item.lemma}{item.readings.length ? `  ${item.readings[0]}` : ""}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", marginVertical: 4 }}>
              <Chip text={item.lang === "zh" ? "中文" : "English"} />
              {item.pos && item.pos !== "unknown" ? <Chip text={item.pos} /> : null}
              {item.matchedBy !== "headword" ? <Chip text={`matched ${item.matchedBy}`} /> : null}
            </View>
            <Text style={s.muted} numberOfLines={2}>{item.preview.length ? item.preview.join("; ") : item.definition ?? ""}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}
export default function SearchTab() { return <SearchScreen />; }
