import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

export const colors = {
  bg: "#FFFFFF",
  fg: "#111111",
  muted: "#5F6368",
  line: "#E3E5E8",
  accent: "#0B57D0",
  danger: "#B3261E",
  chip: "#EEF2FA",
};

export function Button({
  label,
  onPress,
  disabled,
  kind = "primary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: "primary" | "plain";
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={[
        s.btn,
        kind === "plain" && s.btnPlain,
        disabled && { opacity: 0.4 },
      ]}
    >
      <Text style={[s.btnText, kind === "plain" && { color: colors.accent }]}>
        {label}
      </Text>
    </Pressable>
  );
}
export const Chip = ({ text }: { text: string }) => (
  <View style={s.chip}>
    <Text style={s.chipText}>{text}</Text>
  </View>
);

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  h1: { fontSize: 22, fontWeight: "700", color: colors.fg, marginBottom: 8 },
  p: { fontSize: 15, color: colors.fg, lineHeight: 22 },
  muted: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  err: { fontSize: 14, color: colors.danger, marginTop: 12 },
  btn: {
    backgroundColor: colors.accent,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 12,
  },
  btnPlain: {
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: colors.accent,
  },
  btnText: { color: "#fff", fontSize: 16, fontWeight: "600" },
  chip: {
    backgroundColor: colors.chip,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginRight: 6,
    marginBottom: 6,
  },
  chipText: { fontSize: 12, color: colors.fg },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 18,
    color: colors.fg,
  },
  row: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  lemma: { fontSize: 20, fontWeight: "600", color: colors.fg },
  section: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.muted,
    marginTop: 18,
    marginBottom: 6,
    textTransform: "uppercase",
  },
});
