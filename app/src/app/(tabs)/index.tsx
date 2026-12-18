import React, { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";
import { deckStudyCounts, ensureCards } from "@/lib/cards";
import { currentStreak, reviewsToday } from "@/lib/stats";
import { startOfLocalDay } from "@/lib/logic";

export default function Home() {
  const { c, s } = useUi();
  const { state, settings, updateSettings } = useApp();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
  const [stats, setStats] = useState<{ today: number; streak: number; due: number; fresh: number; decks: number } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (state.status === "loading" || state.status === "error" || !settings) return;
      void (async () => {
        const now = new Date();
        const dayStart = startOfLocalDay(now);
        await ensureCards(state.user, settings.mode, null, now);
        const [today, streak, counts] = await Promise.all([
          reviewsToday(state.user, settings.mode, dayStart),
          currentStreak(state.user, settings.mode, now),
          deckStudyCounts(state.user, { lang: settings.mode, now, dayStart, newLimit: settings.newPerDay }),
        ]);
        setStats({ today, streak, due: counts.total.due, fresh: counts.total.fresh, decks: counts.decks.length });
      })();
    }, [state, settings]),
  );
  if (!settings) return null;
  const ready = state.status === "ready";
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingTop: top + 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <View style={{ flex: 1 }}>
          <Segmented label="Learning language" value={settings.mode} onChange={(m) => updateSettings({ mode: m })}
            options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push("/settings")} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="settings-outline" size={24} color={c.muted} />
        </Pressable>
      </View>
      <Pressable accessibilityRole="search" accessibilityLabel="Search the dictionary" onPress={() => router.push("/search")}
        style={[s.card, { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52 }]}>
        <Ionicons name="search-outline" size={20} color={c.muted} />
        <Text style={s.muted}>Search a word</Text>
      </Pressable>
      {!ready ? (
        <View style={s.card}>
          <Text style={s.h2}>Dictionary unavailable</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>The built-in dictionary could not be installed. Open Settings to reset it or import a pack file.</Text>
          {state.status === "error" ? <Text style={s.err}>{state.message}</Text> : <Text style={s.muted}>State: {state.status}</Text>}
          <Button label="Open Settings" onPress={() => router.push("/settings")} />
        </View>
      ) : null}
      {stats ? (
        <>
          <View style={s.card}>
            <Text style={s.h2}>Today's goal</Text>
            <View style={{ flexDirection: "row", alignItems: "baseline", marginTop: 6 }}>
              <Text accessibilityLabel={`${stats.today} of ${settings.dailyGoal} reviews today`} style={{ fontSize: 34, fontWeight: "700", color: c.text }}>{stats.today}</Text>
              <Text style={[s.muted, { marginLeft: 6 }]}>/ {settings.dailyGoal} reviews</Text>
            </View>
            <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: settings.dailyGoal, now: Math.min(stats.today, settings.dailyGoal) }}
              style={{ height: 10, backgroundColor: c.chip, borderRadius: 5, marginTop: 10, overflow: "hidden" }}>
              <View style={{ height: 10, width: `${Math.min(100, (stats.today / settings.dailyGoal) * 100)}%`, backgroundColor: c.primary, borderRadius: 5 }} />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 10 }}>
              <Text style={s.muted}>{stats.today >= settings.dailyGoal ? "Goal reached" : `${settings.dailyGoal - stats.today} to go`}</Text>
              <Text style={{ fontSize: 14, color: stats.streak ? c.accent : c.muted }}>
                <Ionicons name="flame-outline" size={14} /> {stats.streak ? `${stats.streak}-day streak` : "No streak yet"}
              </Text>
            </View>
          </View>
          {stats.due + stats.fresh > 0 ? (
            <View style={s.card}>
              <Text style={s.h2}>{stats.due + stats.fresh} {stats.due + stats.fresh === 1 ? "card" : "cards"} ready</Text>
              <Text style={[s.muted, { marginTop: 2 }]}>{stats.due} due · {stats.fresh} new</Text>
              <Button label="Start review" onPress={() => router.push({ pathname: "/review", params: { deck: "all" } } as any)} />
            </View>
          ) : (
            <View style={s.card}>
              <Text style={s.h2}>{stats.decks ? "All caught up" : "No cards yet"}</Text>
              <Text style={[s.muted, { marginTop: 2 }]}>{stats.decks ? "Nothing is due right now. Come back later, or save more words." : "Save words from the dictionary and they become flashcards."}</Text>
              {!stats.decks ? <Button label="Search words" onPress={() => router.push("/search")} /> : null}
            </View>
          )}
        </>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Pressable accessibilityRole="button" style={[s.card, { flex: 1 }]} onPress={() => router.push("/read")}>
          <Ionicons name="book-outline" size={22} color={c.primary} />
          <Text style={[s.h2, { marginTop: 6 }]}>Read</Text>
          <Text style={s.muted}>Tap any word</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[s.card, { flex: 1 }]} onPress={() => router.push("/library")}>
          <Ionicons name="bookmarks-outline" size={22} color={c.primary} />
          <Text style={[s.h2, { marginTop: 6 }]}>Library</Text>
          <Text style={s.muted}>Saved words</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
