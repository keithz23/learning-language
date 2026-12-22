import React, { useEffect, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";
import { LevelPicker } from "@/components/LevelPicker";
import { prefsFor } from "@/lib/logic";
import { VoiceSettings } from "@/components/VoiceSettings";
import { hasNetworkPermission } from "@/lib/ai/appDeps";
import { resetGrammar } from "@/lib/grammarProgress";

const MiB = (n: number) => `${(n / 1048576).toFixed(0)} MiB`;

export default function SettingsScreen() {
  const { s } = useUi();
  const router = useRouter();
  const { state, settings, updateSettings, updateLangPrefs, setEnglishLevel, removeDictionary } = useApp();
  const [net, setNet] = useState<boolean | null>(null);
  useEffect(() => { void hasNetworkPermission().then(setNet); }, []);
  if (!settings) return null;
  const confirmRemove = () =>
    Alert.alert("Reset dictionary?", "The installed dictionary is deleted and the built-in one is installed again (about a minute). Your saved words, decks, progress and settings are not touched.", [
      { text: "Cancel", style: "cancel" },
      { text: "Reset", style: "destructive", onPress: () => void removeDictionary() },
    ]);
  const confirmGrammarReset = (lang: "en" | "zh", name: string) =>
    Alert.alert(`Reset ${name} grammar progress?`, "This clears your grammar lesson progress, answers and review schedule for this language. It also empties the grammar part of your Mistake Notebook. Flashcards, saved words, reading and listening progress, and the lessons themselves are not touched. This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Reset grammar", style: "destructive", onPress: () => { if (state.status === "ready") void resetGrammar(state.user, lang); } },
    ]);
  const pack = state.status === "ready" ? state.pack : null;
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={s.section}>Appearance</Text>
      <Segmented label="Theme" value={settings.theme} onChange={(theme) => updateSettings({ theme })}
        options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      {(["en", "zh"] as const).map((lang) => {
        const p = prefsFor(settings, lang);
        const name = lang === "en" ? "English" : "繁體中文";
        return (
          <View key={lang}>
            <Text style={s.section}>{name}</Text>
            <VoiceSettings lang={lang} />
            {lang === "en" ? (
              <>
                <Text style={[s.muted, { marginBottom: 6 }]}>Level</Text>
                <LevelPicker value={settings.levelEn} onChange={(v) => void setEnglishLevel(v)} />
              </>
            ) : (
              <Text style={s.muted}>No verified Chinese level data exists yet, so there is no level to choose.</Text>
            )}
            <Text style={[s.muted, { marginTop: 12, marginBottom: 6 }]}>Reviews per day</Text>
            <Segmented label={`${name} reviews per day`} value={p.dailyGoal} onChange={(dailyGoal) => updateLangPrefs(lang, { dailyGoal })}
              options={[10, 20, 40, 80].map((n) => ({ value: n, label: String(n) }))} />
            <Button kind="plain" label={`Reset ${name} grammar progress`} onPress={() => confirmGrammarReset(lang, name)} />
            <Text style={[s.muted, { marginTop: 12, marginBottom: 6 }]}>New cards per day</Text>
            <Segmented label={`${name} new cards per day`} value={p.newPerDay} onChange={(newPerDay) => updateLangPrefs(lang, { newPerDay })}
              options={[0, 5, 10, 20].map((n) => ({ value: n, label: String(n) }))} />
          </View>
        );
      })}
      <Text style={s.section}>Dictionary data</Text>
      <View style={s.card}>
        {pack ? (
          <>
            <Text style={s.h2}>{pack.packId}</Text>
            <Text style={s.muted}>Version {pack.packVersion} · {MiB(pack.bytes)}</Text>
          </>
        ) : (
          <Text style={s.p}>No dictionary installed. Reset to install the built-in one, or import a pack file.</Text>
        )}
        <Button label="Import a pack file" onPress={() => router.push("/import")} kind="plain" />
        <Button label="Reset to built-in dictionary" onPress={confirmRemove} kind="plain" />
      </View>
      <Text style={s.section}>AI (experimental)</Text>
      <Text style={s.muted}>Off unless you turn it on. Everything else in the app works without it.</Text>
      <Button label="AI settings and diagnostics" kind="plain" onPress={() => router.push("/ai" as any)} />
      <Text style={s.section}>About</Text>
      <Button label="Sources and licenses" kind="plain" onPress={() => router.push("/credits" as any)} />
      <Text style={s.muted}>Works fully offline. No account and no tracking. {net === true ? "This is the separate AI network build: it has network permission, used only for an AI server you set up yourself." : net === false ? "This build has no network permission." : ""} Data sources and licenses are listed under Sources and licenses.</Text>
    </ScrollView>
  );
}
