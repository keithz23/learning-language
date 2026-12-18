import React, { createContext, useContext, useMemo } from "react";
import { StyleSheet, useColorScheme } from "react-native";
import { useApp } from "./AppContext";

export type Palette = {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  line: string;
  primary: string;
  onPrimary: string;
  accent: string;
  danger: string;
  chip: string;
  sel: string;
};
export const LIGHT: Palette = {
  bg: "#F7F5F0",
  surface: "#FFFFFF",
  text: "#1C1B18",
  muted: "#5F5B52",
  line: "#DDD8CC",
  primary: "#1F5F5B",
  onPrimary: "#FFFFFF",
  accent: "#B93A22",
  danger: "#B3261E",
  chip: "#EAE6DB",
  sel: "#DCEBE9",
};
export const DARK: Palette = {
  bg: "#14130F",
  surface: "#1F1D18",
  text: "#ECE8DF",
  muted: "#A19B8E",
  line: "#34312A",
  primary: "#6FC2BB",
  onPrimary: "#0B2B29",
  accent: "#F08A6F",
  danger: "#F2B8B5",
  chip: "#2A2822",
  sel: "#1F3836",
};

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg, padding: 16 },
    h1: { fontSize: 24, fontWeight: "700", color: c.text, marginBottom: 8 },
    h2: { fontSize: 18, fontWeight: "600", color: c.text },
    p: { fontSize: 16, color: c.text, lineHeight: 24 },
    muted: { fontSize: 14, color: c.muted, lineHeight: 20 },
    err: { fontSize: 14, color: c.danger, marginTop: 12 },
    card: {
      backgroundColor: c.surface,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.line,
      padding: 14,
      marginBottom: 12,
    },
    btn: {
      backgroundColor: c.primary,
      minHeight: 48,
      paddingHorizontal: 18,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 12,
    },
    btnPlain: {
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: c.primary,
    },
    btnText: { color: c.onPrimary, fontSize: 16, fontWeight: "600" },
    chip: {
      backgroundColor: c.chip,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 3,
      marginRight: 6,
      marginBottom: 6,
    },
    chipText: { fontSize: 12, color: c.text },
    input: {
      borderWidth: 1,
      borderColor: c.line,
      backgroundColor: c.surface,
      borderRadius: 12,
      paddingHorizontal: 14,
      minHeight: 48,
      fontSize: 18,
      color: c.text,
    },
    row: {
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.line,
    },
    lemma: { fontSize: 22, fontWeight: "600", color: c.text },
    section: {
      fontSize: 13,
      fontWeight: "700",
      color: c.muted,
      marginTop: 18,
      marginBottom: 6,
      textTransform: "uppercase",
    },
  });
}
export type Styles = ReturnType<typeof makeStyles>;

const Ctx = createContext<{ c: Palette; s: Styles; dark: boolean }>({
  c: LIGHT,
  s: makeStyles(LIGHT),
  dark: false,
});
export const useUi = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { settings } = useApp();
  const sys = useColorScheme();
  const pref = settings?.theme ?? "system";
  const dark = pref === "dark" || (pref === "system" && sys === "dark");
  const v = useMemo(() => {
    const c = dark ? DARK : LIGHT;
    return { c, s: makeStyles(c), dark };
  }, [dark]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}
