import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, ScrollView, Text, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { Detail, getDetail } from "@/lib/contentDb";
import { saveWord } from "@/lib/userDb";
import { cardStatsForWord, removeSavedWord } from "@/lib/cards";
import {
  DEFAULT_DECK,
  deckIdsForWord,
  ensureDefaultDeck,
  getSavedByRef,
  setDeckMembership,
  setNote,
  MAX_NOTE,
} from "@/lib/decks";
import { DeckSheet } from "@/components/DeckSheet";
import { Button, Chip } from "@/lib/ui";
import { useUi } from "@/lib/theme";

export default function WordScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const [d, setD] = useState<Detail | null | undefined>(undefined);
  const [saved, setSaved] = useState<{ id: string } | null>(null);
  const [note, setNoteText] = useState("");
  const [sheet, setSheet] = useState(false);
  const [deckCount, setDeckCount] = useState(0);

  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      const det = await getDetail(state.content, String(id));
      setD(det);
      if (det) {
        const row = await getSavedByRef(state.user, det.lang, det.id);
        setSaved(row ? { id: row.id } : null);
        setNoteText(row?.note ?? "");
        noteRef.current = { text: row?.note ?? "", dirty: false };
        if (row)
          setDeckCount((await deckIdsForWord(state.user, row.id)).length);
      }
    })();
  }, [id, state]);

  const toggle = useCallback(async () => {
    if (state.status !== "ready" || !d) return;
    if (saved) {
      const stats = await cardStatsForWord(state.user, saved.id);
      const doRemove = async () => {
        await removeSavedWord(state.user, saved.id); // cards, review history and deck memberships go with it
        setSaved(null);
        setNoteText("");
        noteRef.current = { text: "", dirty: false };
        setDeckCount(0);
      };
      if (stats.reviews > 0)
        Alert.alert("Remove this word?", `Its flashcard and ${stats.reviews} ${stats.reviews === 1 ? "review" : "reviews"} will be deleted too. This can't be undone.`, [
          { text: "Cancel", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => void doRemove() },
        ]);
      else await doRemove();
    } else {
      const id = await saveWord(state.user, d, state.pack.packId);
      await setDeckMembership(
        state.user,
        await ensureDefaultDeck(state.user, d.lang as "en" | "zh"),
        id,
        true,
      );
      setSaved({ id });
      setDeckCount(1);
    }
  }, [state, d, saved]);
  // Autosave: Android does not blur a field when the keyboard hides, so save shortly after typing stops,
  // on blur, and when leaving the screen.
  const noteRef = useRef({ text: "", dirty: false });
  const flushNote = useCallback(async () => {
    if (state.status !== "ready" || !saved || !noteRef.current.dirty) return;
    noteRef.current.dirty = false;
    await setNote(state.user, saved.id, noteRef.current.text);
  }, [state, saved]);
  const onNoteChange = (v: string) => { setNoteText(v); noteRef.current = { text: v, dirty: true }; };
  useEffect(() => {
    if (!noteRef.current.dirty) return;
    const h = setTimeout(() => void flushNote(), 500);
    return () => clearTimeout(h);
  }, [note, flushNote]);
  useEffect(() => () => { void flushNote(); }, [flushNote]);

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
      {saved ? (
        <>
          <Text style={s.section}>My note</Text>
          <TextInput
            style={[
              s.input,
              { fontSize: 16, minHeight: 80, textAlignVertical: "top" },
            ]}
            value={note}
            onChangeText={onNoteChange}
            onBlur={flushNote}
            placeholder={
              d.senses.length
                ? "Your own meaning or example"
                : "Write the meaning in your own words"
            }
            placeholderTextColor={c.muted}
            multiline
            maxLength={MAX_NOTE}
            accessibilityLabel="My note"
          />
          <Button
            label={`Decks (${deckCount})`}
            onPress={() => setSheet(true)}
            kind="plain"
          />
        </>
      ) : null}
      <Button
        label={
          saved ? "Remove from saved words" : `Save word to ${DEFAULT_DECK}`
        }
        onPress={toggle}
        kind={saved ? "plain" : "primary"}
      />
      {saved && state.status === "ready" ? (
        <DeckSheet
          visible={sheet}
          onClose={() => setSheet(false)}
          db={state.user}
          lang={d.lang as "en" | "zh"}
          savedWordId={saved.id}
          onChanged={() =>
            void deckIdsForWord(state.user, saved.id).then((x) =>
              setDeckCount(x.length),
            )
          }
        />
      ) : null}
      <Text style={s.section}>Sources</Text>
      {d.sources.map((x) => (
        <Text key={x.slug + x.version} style={s.muted}>
          {x.attribution} — {x.slug} {x.version}, {x.license}
        </Text>
      ))}
    </ScrollView>
  );
}
