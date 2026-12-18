import React from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type { Progress } from "@/lib/packs";
import { useUi } from "@/lib/theme";

const MIB = 1048576;
export function initLabel(p: Progress | null): { text: string; fraction: number | null } {
  if (!p) return { text: "Getting ready…", fraction: null };
  const frac = p.total ? Math.min(1, (p.done ?? 0) / p.total) : null;
  const mib = p.total ? ` (${Math.round((p.done ?? 0) / MIB)} of ${Math.round(p.total / MIB)} MiB)` : "";
  switch (p.phase) {
    case "copy": return { text: `Installing the dictionary${mib}`, fraction: frac };
    case "hash": return { text: "Verifying…", fraction: frac };
    case "check": return { text: "Checking the database…", fraction: null };
    default: return { text: "Almost done…", fraction: null };
  }
}

/** First-launch (and app-update) setup of the dictionary bundled inside the app. Fully offline. */
export function InitScreen({ progress }: { progress: Progress | null }) {
  const { c, s } = useUi();
  const { text, fraction } = initLabel(progress);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center", padding: 28 }}>
      <Text style={[s.h1, { fontSize: 28 }]} accessibilityRole="header">Setting up your dictionary</Text>
      <Text style={[s.p, { marginTop: 8 }]}>This happens once. It works offline: nothing is downloaded and nothing leaves your phone.</Text>
      <View accessibilityRole="progressbar" accessibilityLabel="Dictionary setup progress"
        accessibilityValue={fraction != null ? { min: 0, max: 100, now: Math.round(fraction * 100) } : undefined}
        style={{ height: 10, backgroundColor: c.chip, borderRadius: 5, marginTop: 28, overflow: "hidden" }}>
        {fraction != null ? <View style={{ height: 10, width: `${Math.round(fraction * 100)}%`, backgroundColor: c.primary, borderRadius: 5 }} /> : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", marginTop: 12 }}>
        {fraction == null ? <ActivityIndicator color={c.primary} style={{ marginRight: 8 }} /> : null}
        <Text style={s.muted} accessibilityLiveRegion="polite">{text}</Text>
      </View>
    </View>
  );
}
