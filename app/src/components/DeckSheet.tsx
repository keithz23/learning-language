import React, { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { SQLiteDatabase } from "expo-sqlite";
import { createDeck, DeckError, DeckRow, deckIdsForWord, Lang, listDecks, setDeckMembership } from "@/lib/decks";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

/** Bottom sheet: choose which decks a saved word belongs to, or create a deck. */
export function DeckSheet({ visible, onClose, db, lang, savedWordId, onChanged }: {
  visible: boolean; onClose: () => void; db: SQLiteDatabase; lang: Lang; savedWordId: string; onChanged?: () => void;
}) {
  const { c, s } = useUi();
  const [decks, setDecks] = useState<DeckRow[]>([]);
  const [member, setMember] = useState<Set<string>>(new Set());
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    setDecks(await listDecks(db, lang));
    setMember(new Set(await deckIdsForWord(db, savedWordId)));
  }, [db, lang, savedWordId]);
  useEffect(() => { if (visible) void load(); }, [visible, load]);
  const toggle = async (id: string) => {
    await setDeckMembership(db, id, savedWordId, !member.has(id));
    await load();
    onChanged?.();
  };
  const create = async () => {
    try {
      const id = await createDeck(db, lang, name);
      await setDeckMembership(db, id, savedWordId, true);
      setName(""); setErr(null);
      await load();
      onChanged?.();
    } catch (e: any) {
      setErr(e instanceof DeckError ? e.message : "Couldn't create the deck");
    }
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} onPress={onClose} accessibilityLabel="Close decks" />
      <View style={{ backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, maxHeight: "75%" }}>
        <Text style={s.h2}>Add to decks</Text>
        <ScrollView style={{ marginTop: 8 }} keyboardShouldPersistTaps="handled">
          {decks.map((d) => {
            const on = member.has(d.id);
            return (
              <Pressable key={d.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={d.name}
                onPress={() => toggle(d.id)} style={{ flexDirection: "row", alignItems: "center", minHeight: 48, gap: 12 }}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={24} color={on ? c.primary : c.muted} />
                <Text style={[s.p, { flex: 1 }]}>{d.name}</Text>
                <Text style={s.muted}>{d.count}</Text>
              </Pressable>
            );
          })}
          <Text style={[s.section, { marginTop: 12 }]}>New deck</Text>
          <TextInput style={s.input} value={name} onChangeText={(v) => { setName(v); setErr(null); }} placeholder="Deck name" placeholderTextColor={c.muted} accessibilityLabel="New deck name" maxLength={40} />
          {err ? <Text style={s.err}>{err}</Text> : null}
          <Button label="Create and add" onPress={create} kind="plain" />
        </ScrollView>
        <Button label="Done" onPress={onClose} />
      </View>
    </Modal>
  );
}
