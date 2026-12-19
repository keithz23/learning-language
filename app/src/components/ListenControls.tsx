import React from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SPEEDS } from "@/lib/audioPrefs";
import { useUi } from "@/lib/theme";
import type { Speech } from "@/components/useListenPlayer";
import { voiceStatusText } from "@/lib/audio/voices";
import type { Lang } from "@/lib/reader";

export function Chip({ label, hint, on, press, disabled }: { label: string; hint?: string; on?: boolean; press: () => void; disabled?: boolean }) {
  const { c, s } = useUi();
  return (
    <Pressable onPress={press} disabled={disabled} accessibilityRole="button" accessibilityLabel={hint ?? label} accessibilityState={{ selected: !!on, disabled: !!disabled }}
      style={[s.chip, { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", opacity: disabled ? 0.4 : 1 }, on && { backgroundColor: c.sel, borderWidth: 1, borderColor: c.primary }]}>
      <Text style={[s.chipText, { fontSize: 15 }, on && { color: c.primary, fontWeight: "600" }]}>{label}</Text>
    </Pressable>
  );
}

export function IconBtn({ name, label, press, disabled, big }: { name: React.ComponentProps<typeof Ionicons>["name"]; label: string; press: () => void; disabled?: boolean; big?: boolean }) {
  const { c } = useUi();
  const size = big ? 64 : 48;
  return (
    <Pressable onPress={press} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", marginHorizontal: 6, opacity: disabled ? 0.4 : 1, backgroundColor: big ? c.primary : c.chip }}>
      <Ionicons name={name} size={big ? 32 : 24} color={big ? c.onPrimary : c.primary} />
    </Pressable>
  );
}

export function SpeedRow({ rate, set }: { rate: number; set: (r: number) => void }) {
  const { s } = useUi();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
      <Text style={[s.muted, { marginRight: 8 }]}>Speed</Text>
      {SPEEDS.map((r) => <Chip key={r} label={`${r}×`} hint={`Speed ${r} times`} on={rate === r} press={() => set(r)} />)}
    </View>
  );
}

/** The honest state of the speech engine for this language, with what the system reports and how to fix a missing voice. */
export function VoiceNotice({ speech, lang }: { speech: Speech; lang: Lang }) {
  const { c, s } = useUi();
  if (speech.loading) return null;
  const ok = speech.engine && speech.choice?.voice != null && speech.choice.offline === "reported-offline";
  const text = !speech.engine
    ? "No speech engine is available on this device, so spoken playback is off. Recorded audio packs still play."
    : voiceStatusText(speech.choice!, lang, speech.languageStatus);
  return (
    <View style={[s.card, { borderColor: ok ? c.line : c.accent, marginBottom: 10 }]} accessibilityRole="summary">
      <Text style={s.muted}>{text}</Text>
    </View>
  );
}
