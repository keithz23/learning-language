import React from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";
import { useImport } from "@/lib/useImport";

export default function ImportScreen() {
  const { s } = useUi();
  const router = useRouter();
  const { busy, label, error, done, pick } = useImport();
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={s.p}>
        Choose both <Text style={{ fontWeight: "700" }}>manifest.json</Text> and{" "}
        <Text style={{ fontWeight: "700" }}>content.sqlite</Text> from the pack
        folder. The file is copied into the app, verified (size, SHA-256,
        integrity) and only then activated. If anything fails, your previous
        pack stays active.
      </Text>
      <Button
        label={busy ? "Importing…" : "Choose pack files"}
        onPress={pick}
        disabled={busy}
      />
      {label ? (
        <Text
          accessibilityLabel="Import progress"
          style={[s.p, { marginTop: 16 }]}
        >
          {label}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityLabel="Import error" style={s.err}>
          {error}
        </Text>
      ) : null}
      {done ? (
        <View style={{ marginTop: 16 }}>
          <Text accessibilityLabel="Import done" style={s.h1}>
            Pack imported
          </Text>
          <Text style={s.muted}>
            copy {done.copyMs} ms · verify {done.hashMs} ms · check{" "}
            {done.checkMs} ms · total {done.totalMs} ms
          </Text>
          <Button label="Done" onPress={() => router.back()} />
        </View>
      ) : null}
    </ScrollView>
  );
}
