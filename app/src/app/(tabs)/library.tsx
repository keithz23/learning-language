import React, { useCallback, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { listSaved, SavedWord } from "@/lib/userDb";
import { resolveRef } from "@/lib/contentDb";
import { useUi } from "@/lib/theme";
import { Button, Chip, Segmented } from "@/lib/ui";
import { createDeck, DeckError, DeckRow, listDecks } from "@/lib/decks";

type Row = SavedWord & { status2: "active" | "redirected" | "unavailable" | "no-pack"; target: string | null };

export default function Library() {
  const { state, settings } = useApp();
  const { s } = useUi();
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [view, setView] = useState<"words" | "decks">("words");
  const [decks, setDecks] = useState<DeckRow[]>([]);
  const [newName, setNewName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const { c } = useUi();
  useFocusEffect(
    useCallback(() => {
      if (state.status === "loading" || state.status === "error") return;
      void (async () => {
        const list = await listSaved(state.user);
        const out: Row[] = [];
        for (const w of list) {
          if (state.status !== "ready") { out.push({ ...w, status2: "no-pack", target: null }); continue; }
          const r = await resolveRef(state.content, w.contentRef);
          out.push({ ...w, status2: r.status, target: r.id });
        }
        setRows(out);
        if (settings) setDecks(await listDecks(state.user, settings.mode));
      })();
    }, [state, settings]),
  );
  const shown = (rows ?? []).filter((r) => r.lang === settings?.mode);
  const addDeck = async () => {
    if (state.status === "loading" || state.status === "error" || !settings) return;
    try { await createDeck(state.user, settings.mode, newName); setNewName(""); setErr(null); setDecks(await listDecks(state.user, settings.mode)); }
    catch (e: any) { setErr(e instanceof DeckError ? e.message : "Couldn't create the deck"); }
  };
  return (
    <View style={s.screen}>
      <Segmented label="Library view" value={view} onChange={setView} options={[{ value: "words", label: "Words" }, { value: "decks", label: "Decks" }]} />
      {view === "decks" ? (
        <FlatList
          style={{ marginTop: 8 }}
          data={decks}
          keyExtractor={(d) => d.id}
          ListHeaderComponent={
            <View style={{ marginBottom: 8 }}>
              <TextInput style={s.input} value={newName} onChangeText={(v) => { setNewName(v); setErr(null); }} placeholder="New deck name" placeholderTextColor={c.muted} accessibilityLabel="New deck name" maxLength={40} />
              {err ? <Text style={s.err}>{err}</Text> : null}
              <Button label="Create deck" onPress={addDeck} kind="plain" />
            </View>
          }
          ListEmptyComponent={<Text style={s.muted}>No decks yet. Saving a word creates the "Saved" deck.</Text>}
          renderItem={({ item }) => (
            <Pressable style={[s.row, { flexDirection: "row", justifyContent: "space-between", minHeight: 56, alignItems: "center" }]} accessibilityLabel={`Deck ${item.name}, ${item.count} words`}
              onPress={() => router.push({ pathname: "/deck/[id]", params: { id: item.id } } as any)}>
              <Text style={s.lemma}>{item.name}</Text>
              <Text style={s.muted}>{item.count} {item.count === 1 ? "word" : "words"}</Text>
            </Pressable>
          )}
        />
      ) : (
      <FlatList
        style={{ marginTop: 8 }}
        data={shown}
        keyExtractor={(r) => r.id}
        ListEmptyComponent={<Text style={s.muted}>{rows ? "No saved words in this language yet. Open a word and choose Save word." : "Loading…"}</Text>}
        renderItem={({ item }) => (
          <Pressable style={s.row} disabled={!item.target} onPress={() => item.target && router.push({ pathname: "/word/[id]", params: { id: item.target } })}>
            <Text style={s.lemma}>{item.snapshot.lemma}{item.snapshot.readings[0] ? `  ${item.snapshot.readings[0]}` : ""}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", marginVertical: 4 }}>
              {item.snapshot.level ? <Chip text={item.snapshot.level} /> : null}
              {item.status2 === "redirected" ? <Chip text="moved in current pack" /> : null}
              {item.status2 === "unavailable" ? <Chip text="not in current pack" /> : null}
              {item.status2 === "no-pack" ? <Chip text="no pack imported" /> : null}
            </View>
            <Text style={s.muted} numberOfLines={2}>{item.note ?? item.snapshot.glosses.join("; ")}</Text>
          </Pressable>
        )}
      />
      )}
    </View>
  );
}
