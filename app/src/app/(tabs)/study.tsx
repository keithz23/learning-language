import React from "react";
import { Text, View } from "react-native";
import { useUi } from "@/lib/theme";

export default function Screen() {
  const { s } = useUi();
  return (
    <View style={s.screen}>
      <Text style={s.h1}>Study</Text>
      <Text style={s.p}>Flashcards with spaced repetition arrive in the next slice. Words you save now will be ready.</Text>
    </View>
  );
}
