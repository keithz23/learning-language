import React from "react";
import { Pressable, Text, View } from "react-native";
import { useUi } from "@/lib/theme";
import { EN_LEVELS } from "@/lib/learn";

/** English level chips (A1–C2). Text labels, 44 dp targets, selected state announced. */
export function LevelPicker({ value, onChange, counts }: { value: string; onChange: (v: string) => void; counts?: Record<string, number> }) {
  const { c } = useUi();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="English level" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {EN_LEVELS.map((lv) => {
        const on = lv === value;
        return (
          <Pressable key={lv} accessibilityRole="radio" accessibilityState={{ selected: on }}
            accessibilityLabel={counts ? `Level ${lv}, ${counts[lv] ?? 0} words` : `Level ${lv}`} onPress={() => onChange(lv)}
            style={{ minWidth: 72, minHeight: 48, paddingHorizontal: 14, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primary : c.chip }}>
            <Text style={{ color: on ? c.onPrimary : c.text, fontSize: 16, fontWeight: on ? "700" : "500" }}>{lv}</Text>
            {counts ? <Text style={{ color: on ? c.onPrimary : c.muted, fontSize: 11 }}>{(counts[lv] ?? 0).toLocaleString()}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
