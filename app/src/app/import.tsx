import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { File } from "expo-file-system";
import { useApp } from "@/lib/AppContext";
import { importPack, ImportTimings, Progress } from "@/lib/packs";
import { Button, s } from "@/lib/ui";

export default function ImportScreen() {
  const { reload } = useApp();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportTimings | null>(null);

  async function pick() {
    setError(null);
    setDone(null);
    try {
      const r = await File.pickFileAsync({ multipleFiles: true, mimeTypes: ['*/*'] });
      if (r.canceled) return;
      setBusy(true);
      const res = await importPack(r.result, setProgress);
      setDone(res.timings);
      await reload();
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const label = progress
    ? progress.phase === "hash" && progress.total
      ? `Verifying… ${Math.round(((progress.done ?? 0) / progress.total) * 100)}%`
      : {
          copy: "Copying…",
          hash: "Verifying…",
          check: "Checking database…",
          activate: "Activating…",
        }[progress.phase]
    : null;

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
          <Button label="Start searching" onPress={() => router.replace("/")} />
        </View>
      ) : null}
    </ScrollView>
  );
}
