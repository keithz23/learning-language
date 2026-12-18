import React from "react";
import { Text, View } from "react-native";
import { useUi } from "@/lib/theme";

export default function Screen() {
  const { s } = useUi();
  return (
    <View style={s.screen}>
      <Text style={s.h1}>Read</Text>
      <Text style={s.p}>Paste or import your own text and tap any word to look it up. Coming in a later slice.</Text>
    </View>
  );
}
