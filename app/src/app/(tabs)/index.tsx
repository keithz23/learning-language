import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";

export default function Home() {
  const { c, s } = useUi();
  const { state, settings, updateSettings } = useApp();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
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
          <Text style={s.h2}>Dictionary needed</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>Import the offline dictionary once to search and study. Everything stays on this phone.</Text>
          <Button label="Set up dictionary" onPress={() => router.push("/import")} />
        </View>
      ) : (
        <View style={s.card}>
          <Text style={s.h2}>Today's goal</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>{settings.dailyGoal} reviews a day, {settings.newPerDay} new. Cards and progress arrive with Study.</Text>
        </View>
      )}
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
