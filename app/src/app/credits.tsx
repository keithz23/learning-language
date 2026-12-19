import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";

type Src = { slug: string; version: string; license: string; attribution: string; url: string | null };

/** Sources and licenses. Read from the installed packs' own source records, not hard-coded, so it cannot drift from the data. */
export default function Credits() {
  const { state } = useApp();
  const { c, s } = useUi();
  const [dict, setDict] = useState<Src[] | null>(null);
  const [learn, setLearn] = useState<(Src & { pack: string })[]>([]);
  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      setDict(await state.content.getAllAsync<Src>("SELECT source_slug AS slug, release_version AS version, license, attribution, source_url AS url FROM source_release ORDER BY source_slug"));
      const all: (Src & { pack: string })[] = [];
      for (const p of state.learning)
        for (const r of await p.db.getAllAsync<Src>("SELECT source_slug AS slug, release_version AS version, license, attribution, source_url AS url FROM source_release ORDER BY source_slug")) all.push({ ...r, pack: p.manifest.packId });
      setLearn(all);
    })();
  }, [state]);
  if (state.status !== "ready" || !dict) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  const block = (r: Src, key: string) => (
    <View key={key} style={s.card}>
      <Text style={s.h2}>{r.slug} {r.version}</Text>
      <Text style={[s.p, { marginTop: 4 }]}>{r.attribution}</Text>
      <Text style={s.muted}>License: {r.license}</Text>
      {r.url ? <Text style={s.muted} selectable>{r.url}</Text> : null}
    </View>
  );
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 48 }}>
      <Text style={s.h1}>Sources and licenses</Text>
      <Text style={s.muted}>Everything here works offline. English definitions come from Open English WordNet in its own sense order and are not matched to the sense a level list had in mind (for example "bat"). Dictionary data was prepared from the sources below; licenses and attributions are read from the installed dictionary ({state.pack.packId} {state.pack.packVersion}).</Text>
      <Text style={s.section}>Dictionary</Text>
      {dict.map((r) => block(r, r.slug + r.version))}
      <Text style={s.section}>Learning packs</Text>
      {learn.length ? learn.map((r) => block(r, r.pack + r.slug + r.version)) : <Text style={s.muted}>No learning packs are installed.</Text>}
      <Text style={s.section}>Software</Text>
      <Text style={s.muted}>Flashcard scheduling uses ts-fsrs (the Free Spaced Repetition Scheduler, MIT license).</Text>
      <Text style={s.section}>Not included</Text>
      <Text style={s.muted}>This app does not contain TOCFL, TBCL, HSK or TOEIC word lists. Levels shown for English come from CEFR-J and Octanove as stated above; there are no Chinese level labels.</Text>
    </ScrollView>
  );
}
