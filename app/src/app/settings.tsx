import React from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";

const MiB = (n: number) => `${(n / 1048576).toFixed(0)} MiB`;

export default function SettingsScreen() {
  const { s } = useUi();
  const router = useRouter();
  const { state, settings, updateSettings, removeDictionary } = useApp();
  if (!settings) return null;
  const confirmRemove = () =>
    Alert.alert("Remove dictionary?", "The dictionary file is deleted from this phone. Your saved words and settings stay. You can import it again at any time.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void removeDictionary() },
    ]);
  const pack = state.status === "ready" ? state.pack : null;
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={s.section}>Appearance</Text>
      <Segmented label="Theme" value={settings.theme} onChange={(theme) => updateSettings({ theme })}
        options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
      <Text style={s.section}>Daily goal</Text>
      <Text style={[s.muted, { marginBottom: 6 }]}>Reviews per day</Text>
      <Segmented label="Reviews per day" value={settings.dailyGoal} onChange={(dailyGoal) => updateSettings({ dailyGoal })}
        options={[10, 20, 40, 80].map((n) => ({ value: n, label: String(n) }))} />
      <Text style={[s.muted, { marginTop: 12, marginBottom: 6 }]}>New cards per day</Text>
      <Segmented label="New cards per day" value={settings.newPerDay} onChange={(newPerDay) => updateSettings({ newPerDay })}
        options={[0, 5, 10, 20].map((n) => ({ value: n, label: String(n) }))} />
      <Text style={s.section}>Dictionary data</Text>
      <View style={s.card}>
        {pack ? (
          <>
            <Text style={s.h2}>{pack.packId}</Text>
            <Text style={s.muted}>Version {pack.packVersion} · {MiB(pack.bytes)}</Text>
          </>
        ) : (
          <Text style={s.p}>No dictionary installed.</Text>
        )}
        <Button label={pack ? "Import a new version" : "Import dictionary"} onPress={() => router.push("/import")} kind={pack ? "plain" : "primary"} />
        {pack ? <Button label="Remove dictionary" onPress={confirmRemove} kind="plain" /> : null}
      </View>
      <Text style={s.section}>About</Text>
      <Text style={s.muted}>Works fully offline. No account, no tracking, no network permission. Dictionary data: CC-CEDICT (CC BY-SA 4.0) and CEFR-J; see the Sources section of each word.</Text>
    </ScrollView>
  );
}
