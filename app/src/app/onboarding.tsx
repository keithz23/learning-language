import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";
import { LevelPicker } from "@/components/LevelPicker";
import { prefsFor } from "@/lib/logic";

export default function Onboarding() {
  const { c, s } = useUi();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
  const { settings, updateSettings, updateLangPrefs, setEnglishLevel } = useApp();
  const [step, setStep] = useState(0);
  if (!settings) return null;
  const [err, setErr] = useState<string | null>(null);
  const finish = async () => {
    try { await updateSettings({ onboarded: true }); router.replace("/"); }
    catch (e: any) { setErr(String(e?.message ?? e)); }
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 20, paddingTop: top + 24, paddingBottom: 40 }}>
      {step < 4 ? <Text style={s.muted}>Step {step + 1} of 4</Text> : null}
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
          <Text style={[s.muted, { marginTop: 8 }]}>Each language keeps its own level, goals and progress. You can add the other one later in Settings.</Text>
          <Button label="Continue" onPress={() => setStep(2)} />
        </>
      ) : null}
      {step === 2 ? (
        <>
          <Text style={[s.h1, { marginTop: 12 }]}>Your level</Text>
          {settings.mode === "en" ? (
            <>
              <Text style={[s.muted, { marginBottom: 10 }]}>CEFR-J levels from the built-in dictionary (A1–B2 from CEFR-J, C1–C2 from Octanove). Pick where to start; you can change it any time.</Text>
              <LevelPicker value={settings.levelEn} onChange={(v) => void setEnglishLevel(v)} />
            </>
          ) : (
            <View style={s.card}>
              <Text style={s.h2}>No Chinese levels yet</Text>
              <Text style={[s.muted, { marginTop: 4 }]}>The built-in Chinese dictionary has no verified level data (it is not TOCFL or HSK), so the app does not pretend to have one. You can browse by pinyin, pick words to learn, or learn words from a text you paste.</Text>
            </View>
          )}
          <Button label="Continue" onPress={() => setStep(3)} />
        </>
      ) : null}
      {step === 3 ? (
        <>
          <Text style={[s.h1, { marginTop: 12 }]}>Daily plan{settings.mode === "en" ? " · English" : " · 繁體中文"}</Text>
          <Text style={[s.section, { marginTop: 8 }]}>Reviews per day</Text>
          <Segmented label="Daily goal" value={prefsFor(settings, settings.mode).dailyGoal} onChange={(dailyGoal) => updateLangPrefs(settings.mode, { dailyGoal })}
            options={[10, 20, 40].map((n) => ({ value: n, label: String(n) }))} />
          <Text style={[s.section, { marginTop: 20 }]}>New words per day</Text>
          <Segmented label="New words per day" value={prefsFor(settings, settings.mode).newPerDay} onChange={(newPerDay) => updateLangPrefs(settings.mode, { newPerDay })}
            options={[3, 5, 10, 20].map((n) => ({ value: n, label: String(n) }))} />
          <Text style={[s.muted, { marginTop: 8 }]}>Changeable later in Settings, separately for each language.</Text>
          <Button label="Continue" onPress={() => setStep(4)} />
        </>
      ) : null}
      {step === 4 ? (
        <>
          <Text style={[s.h1, { marginTop: 12 }]}>You're all set</Text>
          <Text style={s.p}>The dictionary is already on this phone and works with no connection. Start a short lesson from Home, browse words by level, or search; saved words become flashcards.</Text>
          {err ? <Text style={s.err}>{err}</Text> : null}
          <Button label="Start learning" onPress={finish} />
        </>
      ) : null}
    </ScrollView>
  );
}
