import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { getDetail, Hit, search } from "@/lib/contentDb";
import { isSaved, saveWord } from "@/lib/userDb";
import { ensureDefaultDeck, setDeckMembership } from "@/lib/decks";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";

/** Bottom sheet for the word tapped in the Reader: meanings from the offline dictionary, save, details. */
export function LookupSheet({ term, lang, onClose }: { term: string | null; lang: "en" | "zh"; onClose: () => void }) {
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  useEffect(() => {
    setHits(null);
    if (!term || state.status !== "ready") return;
    let live = true;
    void (async () => {
      const r = (await search(state.content, lang === "en" ? term.toLowerCase() : term)).filter((h) => h.lang === lang).slice(0, 4);
      const sv = new Set<string>();
      for (const h of r) if (await isSaved(state.user, h.lang, h.id)) sv.add(h.id);
      if (live) { setHits(r); setSaved(sv); }
    })();
    return () => { live = false; };
  }, [term, lang, state]);
  const save = async (h: Hit) => {
    if (state.status !== "ready") return;
    const d = await getDetail(state.content, h.id);
    if (!d) return;
    const id = await saveWord(state.user, d, state.pack.packId);
    await setDeckMembership(state.user, await ensureDefaultDeck(state.user, lang), id, true);
    setSaved((p) => new Set(p).add(h.id));
  };
  return (
    <Modal visible={term != null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)" }} onPress={onClose} accessibilityLabel="Close lookup" />
      <View style={{ backgroundColor: c.surface, padding: 20, paddingBottom: 28, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "65%" }}>
        <Text style={s.h1} accessibilityRole="header">{term}</Text>
        {hits == null ? <ActivityIndicator color={c.primary} style={{ marginVertical: 16 }} /> : null}
        {hits && hits.length === 0 ? <Text style={[s.muted, { marginVertical: 12 }]}>Not in the offline dictionary.</Text> : null}
        <ScrollView>
          {hits?.map((h) => (
            <View key={h.id} style={{ marginTop: 12 }}>
              <Text style={s.lemma}>{h.lemma}{h.readings.length ? `  ${h.readings[0]}` : ""}</Text>
              {h.pos && h.pos !== "unknown" ? <View style={{ flexDirection: "row", marginVertical: 4 }}><Chip text={h.pos} /></View> : null}
              {h.preview.length ? <Text style={s.p}>{h.preview.join("; ")}</Text> : null}
              {h.definition ? <Text style={s.p}><Text style={s.muted}>English definition: </Text>{h.definition}</Text> : null}
              {!h.preview.length && !h.definition ? <Text style={s.muted}>No definition in this pack. Add your own note on the word page.</Text> : null}
              <View style={{ flexDirection: "row", gap: 12, marginTop: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button label={saved.has(h.id) ? "Saved" : "Save word"} disabled={saved.has(h.id)} onPress={() => void save(h)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label="Details" kind="plain" onPress={() => { onClose(); router.push({ pathname: "/word/[id]", params: { id: h.id } }); }} />
                </View>
              </View>
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
