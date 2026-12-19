import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { DeckStudy, deckStudyCounts, ensureCards } from "@/lib/cards";
import { prefsFor, startOfLocalDay } from "@/lib/logic";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

export default function Study() {
  const { state, settings } = useApp();
  const { s } = useUi();
  const router = useRouter();
  const [data, setData] = useState<{ decks: DeckStudy[]; total: { due: number; fresh: number } } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (state.status === "loading" || state.status === "error" || !settings) return;
      void (async () => {
        const now = new Date();
        await ensureCards(state.user, settings.mode, null, now);
        setData(await deckStudyCounts(state.user, { lang: settings.mode, now, dayStart: startOfLocalDay(now), newLimit: prefsFor(settings, settings.mode).newPerDay }));
      })();
    }, [state, settings]),
  );
  const start = (deck: string) => router.push({ pathname: "/review", params: { deck } } as any);
  const total = data ? data.total.due + data.total.fresh : 0;
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 32 }}>
      <View style={s.card}>
        <Text style={s.h2}>Learning path</Text>
        <Text style={[s.muted, { marginTop: 4 }]}>Follow small units that combine words, grammar, reading, listening, dictation, speaking and writing.</Text>
        <Button label="Open my learning path" onPress={() => router.push("/path" as any)} />
        <Button kind="plain" label="Content packs" onPress={() => router.push("/packs" as any)} />
      </View>
      <View style={s.card}>
        <Text style={s.h2}>Grammar</Text>
        <Text style={[s.muted, { marginTop: 4 }]}>Short lessons with Vietnamese explanations, practice, and spaced review. Works offline.</Text>
        <Button label="Open grammar lessons" onPress={() => router.push("/grammar" as any)} />
        <Button kind="plain" label="Mistake Notebook" onPress={() => router.push({ pathname: "/mistakes", params: { lang: settings?.mode ?? "en" } } as any)} />
      </View>
      {!data ? <Text style={s.muted}>Loading…</Text> : data.decks.length === 0 ? (
        <View style={s.card}>
          <Text style={s.h2}>No cards yet</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>Open a word in Search and choose Save word. Every saved word becomes a flashcard.</Text>
          <Button label="Search words" onPress={() => router.push("/search")} />
        </View>
      ) : (
        <>
          <View style={s.card}>
            <Text style={s.h2}>{total ? `${total} ${total === 1 ? "card" : "cards"} to study` : "All caught up"}</Text>
            <Text style={[s.muted, { marginTop: 4 }]}>{data.total.due} due · {data.total.fresh} new today</Text>
            {total ? <Button label="Study all" onPress={() => start("all")} /> : null}
          </View>
          <Text style={s.section}>Decks</Text>
          {data.decks.map((d) => (
            <Pressable key={d.id} accessibilityRole="button" accessibilityLabel={`Study ${d.name}, ${d.due} due, ${d.fresh} new`} onPress={() => start(d.id)}
              style={[s.row, { flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 56 }]}>
              <Text style={s.lemma}>{d.name}</Text>
              <Text style={s.muted}>{d.due} due · {d.fresh} new</Text>
            </Pressable>
          ))}
        </>
      )}
    </ScrollView>
  );
}
