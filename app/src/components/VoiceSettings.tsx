import React, { useState } from "react";
import { Text, View } from "react-native";
import { native } from "@/lib/audio/platform";
import { DEFAULT_TAG, voiceStatusText } from "@/lib/audio/voices";
import { useAudioPrefs, useSpeech } from "@/components/useListenPlayer";
import { Chip } from "@/components/ListenControls";
import { Button } from "@/lib/ui";
import { useUi } from "@/lib/theme";
import type { Lang } from "@/lib/reader";

const SAMPLE: Record<Lang, string> = { en: "This is a test of the voice you will hear when you listen.", zh: "這是聽力練習的語音測試。" };

/** Speech voices for listening, dictation and shadowing: what the system reports for this language, a test button, a voice picker. */
export function VoiceSettings({ lang }: { lang: Lang }) {
  const { s } = useUi();
  const { prefs, update } = useAudioPrefs();
  const speech = useSpeech(lang, prefs.voice[lang]);
  const [msg, setMsg] = useState<string | null>(null);
  const test = async () => {
    setMsg(null);
    const r = await native.ttsSpeak(`test-${Date.now()}`, SAMPLE[lang], speech.choice?.localeUsed ?? DEFAULT_TAG[lang], speech.choice?.voice?.name ?? null, prefs.rate, lang === "zh");
    if (r === "no-voice") setMsg("No voice for this language is available. Install one in Android Settings > System > Languages > Text-to-speech output.");
    else if (r !== "ok") setMsg("The speech engine could not speak. Check that a text-to-speech engine is installed and enabled.");
  };
  return (
    <View style={{ marginTop: 4 }}>
      <Text style={[s.muted, { marginBottom: 4 }]}>Listening voice</Text>
      {speech.loading ? <Text style={s.muted}>Checking the voices on this phone…</Text>
        : !speech.engine ? <Text style={s.muted}>No speech engine is available on this device, so spoken playback is off.</Text>
        : <Text style={s.muted}>{voiceStatusText(speech.choice!, lang, speech.languageStatus)}</Text>}
      {speech.choice && speech.choice.candidates.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 4 }}>
          {speech.choice.candidates.slice(0, 6).map((v) => (
            <Chip key={v.name} label={v.name} hint={`Use the voice ${v.name}`} on={speech.choice?.voice?.name === v.name} press={() => update(lang === "en" ? { voiceEn: v.name } : { voiceZh: v.name })} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row" }}>
        <View style={{ flex: 1 }}><Button label="Test voice" kind="plain" onPress={() => void test()} /></View>
        <View style={{ flex: 1 }}><Button label="Check again" kind="plain" onPress={speech.reload} /></View>
      </View>
      {msg ? <Text style={s.err}>{msg}</Text> : null}
    </View>
  );
}
