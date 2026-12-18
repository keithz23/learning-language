import React, { useCallback, useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { Detail, getDetail } from "@/lib/contentDb";
import { isSaved, removeWord, saveWord, listSaved } from "@/lib/userDb";
import { Button, Chip } from "@/lib/ui";
import { useUi } from "@/lib/theme";

export default function WordScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { s } = useUi();
  const [d, setD] = useState<Detail | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const det = await getDetail(state.content, String(id));
      setD(det);
      if (det) setSaved(await isSaved(state.user, det.lang, det.id));
    })();
  }, [id, state]);

  const toggle = useCallback(async () => {
    if (state.status !== "ready" || !d) return;
    if (saved) {
      const row = (await listSaved(state.user)).find(
        (r) => r.lang === d.lang && r.contentRef === d.id,
      );
      if (row) await removeWord(state.user, row.id);
      setSaved(false);
    } else {
      await saveWord(state.user, d, state.pack.packId);
      setSaved(true);
    }
  }, [state, d, saved]);

  if (d === undefined)
    return (
      <View style={s.screen}>
        <Text style={s.muted}>Loading…</Text>
      </View>
    );
  if (d === null)
    return (
      <View style={s.screen}>
        <Text style={s.p}>This word is not in the active pack.</Text>
      </View>
    );
  const simp = d.forms.filter((f) => f.kind === "simplified");
  const variants = d.forms.filter((f) => f.kind === "variant");
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text accessibilityLabel="Lemma" style={[s.h1, { fontSize: 32 }]}>
        {d.lemma}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Chip text={d.lang === "zh" ? "中文 (Traditional)" : "English"} />
        {d.pos && d.pos !== "unknown" ? <Chip text={d.pos} /> : null}
        {d.levels.map((l, i) => (
          <Chip key={i} text={`${l.scale} ${l.label}`} />
        ))}
      </View>
      {simp.length ? (
        <Text style={s.p}>
          Simplified: {simp.map((f) => f.text).join(", ")}
        </Text>
      ) : null}
      {variants.length ? (
        <Text style={s.p}>
          Variants: {variants.map((f) => f.text).join(", ")}
        </Text>
      ) : null}
      {d.pronunciations.length ? (
        <Text style={s.section}>Pronunciation</Text>
      ) : null}
      {d.pronunciations.map((p, i) => (
        <Text key={i} style={s.p}>
          {p.value} <Text style={s.muted}>({p.type})</Text>
        </Text>
      ))}
      <Text style={s.section}>Meanings</Text>
      {d.senses.length === 0 ? (
        <Text style={s.muted}>No meanings in this pack.</Text>
      ) : null}
      {d.senses.map((sn, i) => (
        <View key={sn.id} style={{ marginBottom: 8 }}>
          {sn.definition ? (
            <Text style={s.p}>
              {i + 1}. {sn.definition}
            </Text>
          ) : null}
          {sn.glosses.map((g, j) => (
            <Text key={j} style={s.p}>
              {sn.definition ? "   " : `${i + 1}. `}
              {g.text}
              {g.quality !== "source" ? (
                <Text style={s.muted}> [{g.quality}]</Text>
              ) : null}
            </Text>
          ))}
        </View>
      ))}
      <Button
        label={saved ? "Remove from saved words" : "Save word"}
        onPress={toggle}
        kind={saved ? "plain" : "primary"}
      />
      <Text style={s.section}>Sources</Text>
      {d.sources.map((x) => (
        <Text key={x.slug + x.version} style={s.muted}>
          {x.attribution} — {x.slug} {x.version}, {x.license}
        </Text>
      ))}
    </ScrollView>
  );
}
