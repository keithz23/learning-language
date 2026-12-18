import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";
import { useImport } from "@/lib/useImport";

export default function Onboarding() {
  const { c, s } = useUi();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
  const { state, settings, updateSettings } = useApp();
  const imp = useImport();
  const [step, setStep] = useState(0);
  if (!settings) return null;
  const ready = state.status === "ready";
  const finish = async () => { await updateSettings({ onboarded: true }); router.replace("/"); };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 20, paddingTop: top + 24, paddingBottom: 40 }}>
      <Text style={s.muted}>Step {step + 1} of 3</Text>
      {step === 0 ? (
        <>
          <Text style={[s.h1, { fontSize: 30, marginTop: 12 }]}>Learn English and Traditional Chinese, offline</Text>
          <Text style={s.p}>Look up words, build decks and review with spaced repetition. No account, no ads, no connection needed. Everything stays on this phone.</Text>
          <Button label="Get started" onPress={() => setStep(1)} />
        </>
      ) : null}
      {step === 1 ? (
        <>
          <Text style={[s.h1, { marginTop: 12 }]}>What are you learning?</Text>
          <Segmented label="Learning language" value={settings.mode} onChange={(mode) => updateSettings({ mode })}
            options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
          <Text style={[s.section, { marginTop: 24 }]}>Daily goal (reviews)</Text>
          <Segmented label="Daily goal" value={settings.dailyGoal} onChange={(dailyGoal) => updateSettings({ dailyGoal })}
            options={[10, 20, 40].map((n) => ({ value: n, label: String(n) }))} />
          <Text style={[s.muted, { marginTop: 8 }]}>You can change this later in Settings. You can switch language any time on Home.</Text>
          <Button label="Continue" onPress={() => setStep(2)} />
        </>
      ) : null}
      {step === 2 ? (
        <>
          <Text style={[s.h1, { marginTop: 12 }]}>Add the dictionary</Text>
          <Text style={s.p}>The dictionary is one file of about 266 MiB. Choose manifest.json and content.sqlite from the pack folder on this phone. The app copies, verifies and activates it; verification can take a couple of minutes, once.</Text>
          {ready ? (
            <View style={s.card}><Text style={s.h2}>Dictionary ready</Text><Text style={s.muted}>{state.status === "ready" ? state.pack.packId : ""}</Text></View>
          ) : (
            <Button label={imp.busy ? "Importing…" : "Choose pack files"} onPress={imp.pick} disabled={imp.busy} />
          )}
          {imp.label ? <Text accessibilityLabel="Import progress" style={[s.p, { marginTop: 16 }]}>{imp.label}</Text> : null}
          {imp.error ? <Text accessibilityLabel="Import error" style={s.err}>{imp.error}</Text> : null}
          <Button label={ready ? "Start learning" : "Skip for now"} onPress={finish} kind={ready ? "primary" : "plain"} disabled={imp.busy} />
        </>
      ) : null}
    </ScrollView>
  );
}
