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
import { englishLevelProgress, EnLevel } from "@/lib/learn";
import { getLastLesson, lessonsCompleted, LastLesson } from "@/lib/lessons";
import { prefsFor, startOfLocalDay } from "@/lib/logic";
import { minutesText, readingStats, ReadingStats } from "@/lib/readingStats";
import { commonErrors, listeningStats, ListeningStats } from "@/lib/listening";
import { PlanCard } from "@/components/PlanCard";

export default function Home() {
  const { c, s } = useUi();
  const { state, settings, updateSettings } = useApp();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
  const [learn, setLearn] = useState<{ saved: number; total: number; lessons: number; last: LastLesson | null } | null>(null);
  const [reading, setReading] = useState<{ week: ReadingStats; total: ReadingStats } | null>(null);
  const [listening, setListening] = useState<{ week: ListeningStats; total: ListeningStats; errors: Array<{ word: string; count: number }> } | null>(null);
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
          deckStudyCounts(state.user, { lang: settings.mode, now, dayStart, newLimit: prefs.newPerDay }),
        ]);
        const [lessons, last] = await Promise.all([lessonsCompleted(state.user, settings.mode), getLastLesson(state.user, settings.mode)]);
        let lp = { saved: 0, total: 0 };
        if (settings.mode === "en" && state.status === "ready") lp = (await englishLevelProgress(state.content, state.user))[settings.levelEn as EnLevel];
        setReading({ week: await readingStats(state.user, settings.mode, new Date(now.getTime() - 7 * 86400000)), total: await readingStats(state.user, settings.mode) });
        setListening({ week: await listeningStats(state.user, settings.mode, new Date(now.getTime() - 7 * 86400000)), total: await listeningStats(state.user, settings.mode), errors: await commonErrors(state.user, settings.mode, 5) });
        setLearn({ ...lp, lessons, last });
        setStats({ today, streak, due: counts.total.due, fresh: counts.total.fresh, decks: counts.decks.length });
      })();
    }, [state, settings]),
  );
  if (!settings) return null;
  const prefs = prefsFor(settings, settings.mode);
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
      {ready ? <PlanCard /> : null}
      {ready && stats && learn ? (
        <View style={s.card}>
          <Text style={s.h2}>{stats.decks || learn.lessons ? "Your learning plan" : "Start here"}</Text>
          {settings.mode === "en" ? (
            <>
              <Text style={[s.muted, { marginTop: 2 }]}>Level {settings.levelEn}: {learn.saved.toLocaleString()} of {learn.total.toLocaleString()} words saved{learn.lessons ? ` · ${learn.lessons} ${learn.lessons === 1 ? "lesson" : "lessons"} completed` : ""}</Text>
              <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: learn.total, now: learn.saved }} style={{ height: 8, backgroundColor: c.chip, borderRadius: 4, marginTop: 8, overflow: "hidden" }}>
                <View style={{ height: 8, width: `${learn.total ? Math.min(100, (learn.saved / learn.total) * 100) : 0}%`, backgroundColor: c.primary }} />
              </View>
              <Button label={learn.last?.kind === "level" ? `Continue: next ${learn.last.level} words` : `Learn new ${settings.levelEn} words`}
                onPress={() => router.push({ pathname: "/lesson", params: { kind: "level", level: learn.last?.kind === "level" ? learn.last.level : settings.levelEn } } as any)} />
            </>
          ) : (
            <Text style={[s.muted, { marginTop: 2 }]}>{learn.lessons ? `${learn.lessons} ${learn.lessons === 1 ? "lesson" : "lessons"} completed. ` : ""}Chinese has no verified level data yet: pick words by pinyin, or read a text and tap words you do not know.</Text>
          )}
          <Button kind="plain" label={settings.mode === "en" ? "Browse levels and themes" : "Pick words to learn"} onPress={() => router.push("/discover" as any)} />
          {settings.mode === "zh" ? <Button kind="plain" label="Read a text" onPress={() => router.push("/read")} /> : null}
        </View>
      ) : null}
      {reading && reading.total.completed + reading.total.inProgress + reading.total.sessions + reading.total.quizzes > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Reading this week. Open the reading library" style={s.card} onPress={() => router.push("/read")}>
          <Text style={s.h2}>Reading</Text>
          <Text style={[s.muted, { marginTop: 2 }]}>
            {reading.total.completed} finished · {reading.total.inProgress} in progress{reading.week.secondsRead ? ` · ${minutesText(reading.week.secondsRead)} this week` : ""}
          </Text>
          {reading.week.wordsLookedUp || reading.week.wordsSaved ? <Text style={s.muted}>This week: {reading.week.wordsLookedUp} {reading.week.wordsLookedUp === 1 ? "word" : "words"} looked up, {reading.week.wordsSaved} saved</Text> : null}
          {reading.total.accuracy !== null ? <Text style={s.muted}>Comprehension questions: {reading.total.accuracy}% correct over {reading.total.quizzes} {reading.total.quizzes === 1 ? "quiz" : "quizzes"}</Text> : null}
        </Pressable>
      ) : null}
      {listening && listening.total.completed + listening.total.inProgress + listening.total.sessions + listening.total.dictations + listening.total.shadowingSessions > 0 ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Listening this week. Open the listening library" style={s.card} onPress={() => router.push("/read")}>
          <Text style={s.h2}>Listening</Text>
          <Text style={[s.muted, { marginTop: 2 }]}>
            {listening.total.completed} finished · {listening.total.inProgress} in progress{listening.week.secondsListened ? ` · ${minutesText(listening.week.secondsListened)} this week` : ""}
          </Text>
          {listening.total.dictationAccuracy !== null ? <Text style={s.muted}>Dictation: {listening.total.dictationAccuracy}% of words correct over {listening.total.dictations} {listening.total.dictations === 1 ? "sentence" : "sentences"}{listening.total.dictationRetries ? ` (${listening.total.dictationRetries} retries)` : ""}</Text> : null}
          {listening.errors.length ? <Text style={s.muted}>Words you miss most: {listening.errors.map((e) => `${e.word} (${e.count})`).join(", ")}</Text> : null}
          {listening.total.shadowingSessions ? <Text style={s.muted}>Shadowing: {listening.total.shadowingSessions} {listening.total.shadowingSessions === 1 ? "session" : "sessions"}, {listening.total.recordings} {listening.total.recordings === 1 ? "recording" : "recordings"} kept on this phone</Text> : null}
        </Pressable>
      ) : null}
      {stats ? (
        <>
          <View style={s.card}>
            <Text style={s.h2}>Today's goal</Text>
            <View style={{ flexDirection: "row", alignItems: "baseline", marginTop: 6 }}>
              <Text accessibilityLabel={`${stats.today} of ${prefs.dailyGoal} reviews today`} style={{ fontSize: 34, fontWeight: "700", color: c.text }}>{stats.today}</Text>
              <Text style={[s.muted, { marginLeft: 6 }]}>/ {prefs.dailyGoal} reviews</Text>
            </View>
            <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: prefs.dailyGoal, now: Math.min(stats.today, prefs.dailyGoal) }}
              style={{ height: 10, backgroundColor: c.chip, borderRadius: 5, marginTop: 10, overflow: "hidden" }}>
              <View style={{ height: 10, width: `${Math.min(100, (stats.today / prefs.dailyGoal) * 100)}%`, backgroundColor: c.primary, borderRadius: 5 }} />
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 10 }}>
              <Text style={s.muted}>{stats.today >= prefs.dailyGoal ? "Goal reached" : `${prefs.dailyGoal - stats.today} to go`}</Text>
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
