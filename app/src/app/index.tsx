import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { Link, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { Hit, search } from "@/lib/contentDb";
import { Button, Chip, colors, s } from "@/lib/ui";

export function SearchScreen({ initialQuery = '' }: { initialQuery?: string }) {
  const { state } = useApp();
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (state.status !== "ready") return;
    const my = ++seq.current;
    if (!q.trim()) {
      setHits(null);
      setMs(null);
      return;
    }
    const t = setTimeout(async () => {
      const t0 = Date.now();
      try {
        const r = await search(state.content, q);
        if (my === seq.current) {
          setHits(r);
          setMs(Date.now() - t0);
        }
      } catch {
        if (my === seq.current) setHits([]);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [q, state]);

  if (state.status === "loading")
    return (
      <View style={s.screen}>
        <ActivityIndicator />
      </View>
    );
  if (state.status === "error")
    return (
      <View style={s.screen}>
        <Text style={s.h1}>Something went wrong</Text>
        <Text style={s.err}>{state.message}</Text>
      </View>
    );
  if (state.status === "needs-import")
    return (
      <View style={s.screen}>
        <Text style={s.h1}>Dictionary pack needed</Text>
        <Text style={s.p}>
          This app works fully offline. Import the dictionary pack once
          (manifest.json and content.sqlite, about 266 MiB) from this device's
          storage.
        </Text>
        <Button
          label="Import dictionary pack"
          onPress={() => router.push("/import")}
        />
        <Link href="/saved" style={[s.muted, { marginTop: 16 }]}>
          Saved words
        </Link>
      </View>
    );
  return (
    <View style={s.screen}>
      <TextInput
        style={s.input}
        value={q}
        onChangeText={setQ}
        placeholder="English, 繁體中文 or pinyin (ping2 guo3)"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Search"
        returnKeyType="search"
      />
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          marginTop: 8,
        }}
      >
        <Text style={s.muted}>
          {hits == null
            ? "Pack: " + state.pack.packId
            : `${hits.length} result(s)${ms != null ? ` · ${ms} ms` : ""}`}
        </Text>
        <Link href="/saved" style={[s.muted, { color: colors.accent }]}>
          Saved words
        </Link>
      </View>
      <FlatList
        data={hits ?? []}
        keyExtractor={(h) => h.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          hits != null ? (
            <Text style={[s.muted, { marginTop: 24 }]}>
              No exact match. Search is exact: headword, variant or numbered
              pinyin.
            </Text>
          ) : null
        }
        renderItem={({ item }) => (
          <Pressable
            style={s.row}
            accessibilityLabel={`Result ${item.lemma}`}
            onPress={() =>
              router.push({ pathname: "/word/[id]", params: { id: item.id } })
            }
          >
            <Text style={s.lemma}>
              {item.lemma}
              {item.readings.length ? `  ${item.readings[0]}` : ""}
            </Text>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                marginVertical: 4,
              }}
            >
              <Chip text={item.lang === "zh" ? "中文" : "English"} />
              {item.pos && item.pos !== "unknown" ? (
                <Chip text={item.pos} />
              ) : null}
              {item.matchedBy !== "headword" ? (
                <Chip text={`matched ${item.matchedBy}`} />
              ) : null}
            </View>
            <Text style={s.muted} numberOfLines={2}>
              {item.preview.join("; ")}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

export default function Home() {
  return <SearchScreen />;
}
