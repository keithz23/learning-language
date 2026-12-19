import React, { useCallback, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { addText, listTexts, MAX_BODY, ReaderError, ReaderText } from "@/lib/reader";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";
import { File } from "expo-file-system";
import { decodeTxt, MAX_TXT_BYTES, TextImportError, titleFromFileName } from "@/lib/textlearn";

export default function Screen() {
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [texts, setTexts] = useState<ReaderText[]>([]);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const lang = settings?.mode ?? "en";
  const load = useCallback(async () => {
    if (state.status === "loading" || state.status === "error") return;
    setTexts(await listTexts(state.user, lang));
  }, [state, lang]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (state.status === "loading" || state.status === "error") return <View style={s.screen} />;
  const save = async () => {
    try {
      const id = await addText(state.user, lang, title, body);
      setTitle(""); setBody(""); setErr(null); setAdding(false);
      await load();
      router.push({ pathname: "/text/[id]", params: { id } } as any);
    } catch (e) {
      setErr(e instanceof ReaderError ? e.message : "Couldn't save the text");
    }
  };
  const importTxt = async () => {
    setErr(null);
    try {
      const r = await File.pickFileAsync({ multipleFiles: false, mimeTypes: ["text/plain"] });
      if (r.canceled) return;
      const f = r.result;
      if ((f.size ?? 0) > MAX_TXT_BYTES) throw new TextImportError("That file is too large. Split it into smaller texts.");
      const id = await addText(state.user, lang, titleFromFileName(f.name), decodeTxt(await f.bytes()));
      await load();
      router.push({ pathname: "/text/[id]", params: { id } } as any);
    } catch (e) {
      setErr(e instanceof ReaderError || e instanceof TextImportError ? e.message : "Couldn't import that file");
    }
  };
  if (adding)
    return (
      <View style={s.screen}>
        <Text style={s.h1}>New text</Text>
        <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="Title (optional)" placeholderTextColor={c.muted} accessibilityLabel="Title" maxLength={80} />
        <TextInput style={[s.input, { height: 220, textAlignVertical: "top", marginTop: 12 }]} value={body} onChangeText={setBody} multiline
          placeholder={lang === "zh" ? "Paste Traditional Chinese text here" : "Paste English text here"} placeholderTextColor={c.muted} accessibilityLabel="Text" />
        <Text style={[s.muted, { marginTop: 6 }]}>{[...body].length.toLocaleString("en-US")} / {MAX_BODY.toLocaleString("en-US")} characters. Stays on this phone.</Text>
        {err ? <Text style={s.err}>{err}</Text> : null}
        <Button label="Save and read" onPress={() => void save()} />
        <Button label="Cancel" kind="plain" onPress={() => { setAdding(false); setErr(null); }} />
      </View>
    );
  return (
    <View style={s.screen}>
      <Text style={s.h1}>Read</Text>
      <Text style={[s.muted, { marginBottom: 8 }]}>Paste text or import a .txt file, tap any word to look it up, or learn the new words in it.</Text>
      <Button label="Paste text" onPress={() => setAdding(true)} />
      <Button label="Import a .txt file" kind="plain" onPress={() => void importTxt()} />
      {err ? <Text style={s.err}>{err}</Text> : null}
      <FlatList
        data={texts}
        keyExtractor={(t) => t.id}
        ListEmptyComponent={<Text style={[s.muted, { marginTop: 24 }]}>No texts yet. Paste an article, a message or a lesson you want to read.</Text>}
        renderItem={({ item }) => (
          <Pressable style={s.row} accessibilityRole="button" accessibilityLabel={`Open ${item.title}`} onPress={() => router.push({ pathname: "/text/[id]", params: { id: item.id } } as any)}>
            <Text style={s.lemma} numberOfLines={1}>{item.title}</Text>
            <Text style={s.muted}>{new Date(item.created_at_utc).toLocaleDateString()}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}
