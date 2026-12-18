import React, { useState } from "react";
import { ScrollView, Text } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";

export default function Onboarding() {
  const { c, s } = useUi();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
  const { settings, updateSettings } = useApp();
  const [step, setStep] = useState(0);
  if (!settings) return null;
  const [err, setErr] = useState<string | null>(null);
  const finish = async () => {
    try { await updateSettings({ onboarded: true }); router.replace("/"); }
    catch (e: any) { setErr(String(e?.message ?? e)); }
  };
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
          <Text style={[s.h1, { marginTop: 12 }]}>You're all set</Text>
          <Text style={s.p}>The dictionary is already on this phone and works with no connection. Search a word, save it, and it becomes a flashcard.</Text>
          {err ? <Text style={s.err}>{err}</Text> : null}
          <Button label="Start learning" onPress={finish} />
        </>
      ) : null}
    </ScrollView>
  );
}
