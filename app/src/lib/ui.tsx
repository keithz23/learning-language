import React from "react";
import { Pressable, Text, View } from "react-native";
import { useUi } from "./theme";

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
  const { c, s } = useUi();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.btn,
        kind === "plain" && s.btnPlain,
        disabled && { opacity: 0.4 },
        pressed && { opacity: 0.8 },
      ]}
    >
      <Text style={[s.btnText, kind === "plain" && { color: c.primary }]}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Chip({ text }: { text: string }) {
  const { s } = useUi();
  return (
    <View style={s.chip}>
      <Text style={s.chipText}>{text}</Text>
    </View>
  );
}
/** Segmented control: options are always readable text (not colour-only). */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const { c } = useUi();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        flexDirection: "row",
        backgroundColor: c.chip,
        borderRadius: 999,
        padding: 3,
      }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 12,
              backgroundColor: on ? c.primary : "transparent",
            }}
          >
            <Text
              style={{
                color: on ? c.onPrimary : c.text,
                fontSize: 15,
                fontWeight: on ? "600" : "400",
              }}
            >
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
