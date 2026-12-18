import React, { useCallback, useState } from "react";
import { Alert, FlatList, Pressable, Text, TextInput, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { DEFAULT_DECK, DeckError, deleteDeck, getDeck, listDeckWords, renameDeck, setDeckMembership } from "@/lib/decks";
import type { SavedWord } from "@/lib/userDb";
import { resolveRef } from "@/lib/contentDb";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

export default function DeckScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [deck, setDeck] = useState<{ id: string; name: string } | null | undefined>(undefined);
  const [words, setWords] = useState<SavedWord[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (state.status === "loading" || state.status === "error") return;
    const d = await getDeck(state.user, String(id));
    setDeck(d);
    if (d) { setName(d.name); setWords(await listDeckWords(state.user, d.id)); }
  }, [state, id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status === "loading" || state.status === "error" || deck === undefined) return <View style={s.screen} />;
  if (deck === null) return <View style={s.screen}><Text style={s.p}>This deck no longer exists.</Text></View>;
  const save = async () => {
    try { await renameDeck(state.user, deck.id, name); setErr(null); setRenaming(false); await load(); }
    catch (e: any) { setErr(e instanceof DeckError ? e.message : "Couldn't rename"); }
  };
  const confirmDelete = () =>
    Alert.alert(`Delete "${deck.name}"?`, "The deck is deleted. The words stay in your saved words.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => { await deleteDeck(state.user, deck.id); router.back(); } },
    ]);
  return (
    <View style={s.screen}>
      <Stack.Screen options={{ title: deck.name }} />
      {renaming ? (
        <View>
          <TextInput style={s.input} value={name} onChangeText={(v) => { setName(v); setErr(null); }} accessibilityLabel="Deck name" maxLength={40} autoFocus />
          {err ? <Text style={s.err}>{err}</Text> : null}
          <Button label="Save name" onPress={save} />
        </View>
      ) : deck.name !== DEFAULT_DECK ? (
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}><Button label="Rename" onPress={() => setRenaming(true)} kind="plain" /></View>
          <View style={{ flex: 1 }}><Button label="Delete deck" onPress={confirmDelete} kind="plain" /></View>
        </View>
      ) : null}
      <FlatList
        style={{ marginTop: 8 }}
        data={words}
        keyExtractor={(w) => w.id}
        ListEmptyComponent={<Text style={s.muted}>No words in this deck yet. Open a word and choose Decks.</Text>}
        renderItem={({ item }) => (
          <View style={[s.row, { flexDirection: "row", alignItems: "center" }]}>
            <Pressable style={{ flex: 1, minHeight: 48 }} onPress={async () => {
              if (state.status !== "ready") return;
              const r = await resolveRef(state.content, item.contentRef);
              if (r.id) router.push({ pathname: "/word/[id]", params: { id: r.id } });
            }}>
              <Text style={s.lemma}>{item.snapshot.lemma}{item.snapshot.readings[0] ? `  ${item.snapshot.readings[0]}` : ""}</Text>
              <Text style={s.muted} numberOfLines={1}>{item.note ?? item.snapshot.glosses.join("; ")}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.snapshot.lemma} from deck`} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 8 }}
              onPress={async () => { await setDeckMembership(state.user, deck.id, item.id, false); await load(); }}>
              <Text style={{ color: c.primary, fontSize: 14 }}>Remove</Text>
            </Pressable>
          </View>
        )}
      />
    </View>
  );
}
