import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { getDetail, Hit, search } from "@/lib/contentDb";
import { saveWord } from "@/lib/userDb";
import { setKnown } from "@/lib/saved";
import { stateOfSaved, STATE_LABEL } from "@/lib/vocabState";
import { logEvent } from "@/lib/readingStats";
import { baseFormCandidates } from "@/lib/morphology";
import { ensureDefaultDeck, setDeckMembership } from "@/lib/decks";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";

/** Bottom sheet for the word tapped in the Reader: meanings from the offline dictionary, save, details. */
export function LookupSheet({ term, lang, onClose, onChanged, context }: { term: string | null; lang: "en" | "zh"; onClose: () => void; onChanged?: () => void; context?: { kind: "pack" | "text"; id: string } }) {
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [saved, setSaved] = useState<Map<string, { swId: string; known: boolean; reviewed: boolean }>>(new Map());
  const [note, setNote] = useState<string | null>(null);
  const [guess, setGuess] = useState<string | null>(null);
  useEffect(() => {
    setHits(null);
    if (!term || state.status !== "ready") return;
    let live = true;
    void (async () => {
      let r = (await search(state.content, lang === "en" ? term.toLowerCase() : term)).filter((h) => h.lang === lang).slice(0, 4);
      let via: string | null = null;
      if (!r.length && lang === "en")
        for (const cand of baseFormCandidates(term)) {
          const rr = (await search(state.content, cand)).filter((h) => h.lang === "en").slice(0, 4);
          if (rr.length) { r = rr; via = cand; break; }
        }
      const sv = new Map<string, { swId: string; known: boolean; reviewed: boolean }>();
      for (const h of r) {
        const row = await state.user.getFirstAsync<{ id: string; status: string; reviewed: number }>(
          `SELECT s.id AS id, s.status AS status, EXISTS(SELECT 1 FROM card c JOIN review_log l ON l.card_id = c.id WHERE c.saved_word_id = s.id AND l.undone_at_utc IS NULL) AS reviewed
             FROM saved_word s WHERE s.language_code = ? AND s.content_ref = ?`, [h.lang, h.id]);
        if (row) sv.set(h.id, { swId: row.id, known: row.status === "known", reviewed: row.reviewed === 1 });
      }
      if (live) { setGuess(via); setHits(r); setSaved(sv); setNote(null); if (context) for (const h of r) await logEvent(state.user, lang, "lookup", h.id, context.kind, context.id); }
    })();
    return () => { live = false; };
  }, [term, lang, state]);
  const save = async (h: Hit) => {
    if (state.status !== "ready") return;
    const d = await getDetail(state.content, h.id);
    if (!d) return;
    const id = await saveWord(state.user, d, state.pack.packId);
    if (saved.get(h.id)?.known) await setKnown(state.user, id, false);
    await setDeckMembership(state.user, await ensureDefaultDeck(state.user, lang), id, true);
    setSaved((p) => new Map(p).set(h.id, { swId: id, known: false, reviewed: p.get(h.id)?.reviewed ?? false }));
    if (context) await logEvent(state.user, lang, "save", h.id, context.kind, context.id);
    setNote("Added to your Saved deck: it will come up in your reviews.");
    onChanged?.();
  };
  const toggleKnown = async (h: Hit) => {
    if (state.status !== "ready") return;
    const cur = saved.get(h.id);
    let id = cur?.swId;
    if (!id) { const d = await getDetail(state.content, h.id); if (!d) return; id = await saveWord(state.user, d, state.pack.packId); }
    const known = !cur?.known;
    await setKnown(state.user, id, known);
    setSaved((p) => new Map(p).set(h.id, { swId: id!, known, reviewed: cur?.reviewed ?? false }));
    if (known && context) await logEvent(state.user, lang, "known", h.id, context.kind, context.id);
    setNote(known ? "Marked as known: it leaves your review queue." : "No longer marked as known.");
    onChanged?.();
  };
  return (
    <Modal visible={term != null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)" }} onPress={onClose} accessibilityLabel="Close lookup" />
      <View style={{ backgroundColor: c.surface, padding: 20, paddingBottom: 28, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "65%" }}>
        <Text style={s.h1} accessibilityRole="header">{term}</Text>
        {guess ? <Text style={[s.muted, { marginBottom: 4 }]}>“{term}” is not in the dictionary. Showing “{guess}”, a possible base form: this is a guess from the word ending, not dictionary data.</Text> : null}
        {hits == null ? <ActivityIndicator color={c.primary} style={{ marginVertical: 16 }} /> : null}
        {hits && hits.length === 0 ? <Text style={[s.muted, { marginVertical: 12 }]}>Not in the offline dictionary.</Text> : null}
        {note ? <Text style={[s.muted, { marginTop: 4 }]} accessibilityLiveRegion="polite">{note}</Text> : null}
        <ScrollView>
          {hits?.map((h) => (
            <View key={h.id} style={{ marginTop: 12 }}>
              <Text style={s.lemma}>{h.lemma}{h.readings.length ? `  ${h.readings[0]}` : ""}</Text>
              <Text style={s.muted}>{STATE_LABEL[saved.has(h.id) ? stateOfSaved(saved.get(h.id)!.known ? "known" : "new", saved.get(h.id)!.reviewed) : "unknown"]}</Text>
              {h.pos && h.pos !== "unknown" ? <View style={{ flexDirection: "row", marginVertical: 4 }}><Chip text={h.pos} /></View> : null}
              {h.preview.length > 1 ? h.preview.map((g, i) => <Text key={i} style={s.p}>{i + 1}. {g}</Text>) : h.preview.length ? <Text style={s.p}>{h.preview[0]}</Text> : null}
              {h.definition ? <Text style={s.p}><Text style={s.muted}>English definition: </Text>{h.definition}</Text> : null}
              {!h.preview.length && !h.definition ? <Text style={s.muted}>No definition in this pack. Add your own note on the word page.</Text> : null}
              <View style={{ flexDirection: "row", gap: 12, marginTop: 8 }}>
                <View style={{ flex: 1 }}>
                  <Button label={saved.has(h.id) && !saved.get(h.id)!.known ? "Saved" : "Save word"} disabled={saved.has(h.id) && !saved.get(h.id)!.known} onPress={() => void save(h)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label={saved.get(h.id)?.known ? "Not known" : "Mark as known"} kind="plain" onPress={() => void toggleKnown(h)} />
                </View>
              </View>
              <Button label="Details and all meanings" kind="plain" onPress={() => { onClose(); router.push({ pathname: "/word/[id]", params: { id: h.id } }); }} />
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
