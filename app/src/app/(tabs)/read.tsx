import React, { useCallback, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { addText, listTextSummaries, MAX_BODY, ReaderError } from "@/lib/reader";
import { applyFilter, continueReading, facets, Filter, fromPassage, fromText, LibraryItem, NO_FILTER, progressOf, recentlyRead, sortLibrary, spokenTimeText, statusOf } from "@/lib/library";
import { listeningMap } from "@/lib/listening";
import { audioAvailability, installAudioPack } from "@/lib/audioPacks";
import { listeningStats } from "@/lib/listening";
import { listPassages } from "@/lib/readingPack";
import { installReadingPack } from "@/lib/readingPacks";
import { setBookmark, stateKey, stateMap } from "@/lib/readingState";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";
import { pickPackFiles, clearPackPick } from "@/lib/packPick";
import { Ionicons } from "@expo/vector-icons";
import { decodeTxt, MAX_TXT_BYTES, TextImportError, titleFromFileName } from "@/lib/textlearn";

export default function Screen() {
  const { state, settings, reload } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [avail, setAvail] = useState<Map<string, { sentences: number; preview: boolean }>>(new Map());
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [mode, setMode] = useState<"read" | "listen">("read");
  const lang = settings?.mode ?? "en";
  const load = useCallback(async () => {
    if (state.status !== "ready") return;
    const states = mode === "listen" ? await listeningMap(state.user, lang) : await stateMap(state.user, lang);
    const all: LibraryItem[] = [];
    for (const pk of state.reading)
      for (const p of await listPassages(pk.db, pk.manifest, lang)) all.push(fromPassage(p, states.get(stateKey("pack", p.id))));
    for (const t of await listTextSummaries(state.user, lang)) all.push(fromText(t, t.chars, states.get(stateKey("text", t.id))));
    setItems(sortLibrary(all));
    setAvail(mode === "listen" ? await audioAvailability() : new Map());
  }, [state, lang, mode]);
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
      const { files } = await pickPackFiles();
      if (!files.length) { setErr("No file was selected."); return; }
      const f = files[0];
      if ((f.size ?? 0) > MAX_TXT_BYTES) throw new TextImportError("That file is too large. Split it into smaller texts.");
      const id = await addText(state.user, lang, titleFromFileName(f.name), decodeTxt(await f.bytes()));
      await load();
      router.push({ pathname: "/text/[id]", params: { id } } as any);
    } catch (e) {
      setErr(e instanceof ReaderError || e instanceof TextImportError ? e.message : "Couldn't import that file");
    } finally { clearPackPick(); }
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
  const importPack = async () => {
    if (state.status !== "ready") return;
    setErr(null); setNote(null);
    try {
      const { files } = await pickPackFiles();
      if (!files.length) { setErr("No file was selected. Long-press manifest.json, tap the other file too, then press Select."); return; }
      const m = await installReadingPack(files, state.pack);
      setNote(`Installed reading pack ${m.packId} ${m.packVersion}.`);
      await reload();
    } catch (e: any) { setErr(String(e?.message ?? e)); }
  };
  const importAudio = async () => {
    setErr(null); setNote(null);
    try {
      const { files } = await pickPackFiles();
      if (!files.length) { setErr("No file was selected. Long-press manifest.json, tap the other file too, then press Select."); return; }
      const m = await installAudioPack(files);
      setNote(`Installed audio pack ${m.packId} ${m.packVersion}${m.fixture ? " (PREVIEW: unreviewed test audio)" : ""}.`);
      await load();
    } catch (e: any) { setErr(String(e?.message ?? e)); }
  };
  const open = (i: LibraryItem) =>
    mode === "listen" ? router.push({ pathname: "/listen/[id]", params: { id: i.id, pack: i.packId, kind: i.kind } } as any) : router.push(i.kind === "pack" ? ({ pathname: "/passage/[id]", params: { id: i.id, pack: i.packId } } as any) : ({ pathname: "/text/[id]", params: { id: i.id } } as any));
  const toggleSave = async (i: LibraryItem) => { await setBookmark(state.user, i.kind, i.id, i.lang, !i.state.bookmarked); await load(); };
  const shown = applyFilter(items, filter);
  const fx = facets(items);
  const resume = continueReading(items);
  const recent = recentlyRead(items, 3).filter((i) => i.id !== resume?.id);
  const rIssues = state.status === "ready" ? state.readingIssues : [];
  const hasBuiltIn = items.some((i) => i.kind === "pack");
  const Chipbtn = ({ label, on, press }: { label: string; on: boolean; press: () => void }) => (
    <Pressable onPress={press} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={label}
      style={[s.chip, { minHeight: 36, justifyContent: "center", paddingHorizontal: 12 }, on && { backgroundColor: c.sel, borderWidth: 1, borderColor: c.primary }]}>
      <Text style={[s.chipText, on && { color: c.primary, fontWeight: "600" }]}>{label}</Text>
    </Pressable>
  );
  const ListenSummary = ({ lang: l }: { lang: "en" | "zh" }) => {
    const [st, setSt] = useState<Awaited<ReturnType<typeof listeningStats>> | null>(null);
    React.useEffect(() => { if (state.status === "ready") void listeningStats(state.user, l).then(setSt); }, [l]);
    if (!st || (!st.secondsListened && !st.completed && !st.dictations)) return <Text style={[s.muted, { marginBottom: 6 }]}>Listen to a reading read aloud by your device's voice, then try dictation or shadowing. Nothing leaves this phone.</Text>;
    return <Text style={[s.muted, { marginBottom: 6 }]}>{st.secondsListened < 60 ? `${st.secondsListened} sec` : `${Math.round(st.secondsListened / 60)} min`} listened · {st.completed} finished{st.dictations ? ` · dictation ${st.dictationAccuracy}% over ${st.dictations} sentence${st.dictations === 1 ? "" : "s"}` : ""}</Text>;
  };
  const Row = ({ item }: { item: LibraryItem }) => {
    const st = statusOf(item.state), pct = Math.round(progressOf(item.state) * 100);
    const meta = [item.topicTitle, item.level, item.lengthText, mode === "listen" ? spokenTimeText(item.spokenMinutes) : item.timeText].filter(Boolean).join(" · ");
    return (
      <View style={[s.row, { flexDirection: "row", alignItems: "center" }]}>
        <Pressable style={{ flex: 1, minHeight: 48 }} accessibilityRole="button" onPress={() => open(item)}
          accessibilityLabel={`${mode === "listen" ? "Listen to" : "Open"} ${item.title}. ${item.kind === "pack" ? "Built-in" : "Your text"}.${item.unreviewed ? " Unreviewed draft." : ""}${st === "done" ? " Finished." : st === "inProgress" ? ` ${pct} percent ${mode === "listen" ? "heard" : "read"}.` : ""}`}>
          <Text style={s.lemma} numberOfLines={2}>{item.title}{item.unreviewed ? "  [UNREVIEWED]" : ""}</Text>
          {item.subtitle ? <Text style={s.muted} numberOfLines={1}>{item.subtitle}</Text> : null}
          <Text style={s.muted}>{item.kind === "text" ? `Your text · ${meta}` : meta}</Text>
          {mode === "listen" ? <Text style={s.muted}>{(() => { const a = item.kind === "pack" ? avail.get(item.id) : undefined; return a ? `Audio pack: ${a.sentences} sentence clip${a.sentences === 1 ? "" : "s"}${a.preview ? " (PREVIEW, machine-generated, unreviewed)" : ""} · device voice for the rest` : "Audio: your device's voice"; })()}</Text> : null}
          {st !== "new" ? (
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4 }}>
              <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: c.chip }}><View style={{ width: `${pct}%`, height: 4, borderRadius: 2, backgroundColor: c.primary }} /></View>
              <Text style={[s.muted, { marginLeft: 8 }]}>{st === "done" ? "Finished" : `${pct}%`}</Text>
            </View>
          ) : null}
        </Pressable>
        {mode === "read" ? <Pressable onPress={() => void toggleSave(item)} accessibilityRole="button" hitSlop={8} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
          accessibilityLabel={item.state.bookmarked ? `Remove ${item.title} from saved` : `Save ${item.title}`} accessibilityState={{ selected: item.state.bookmarked }}>
          <Ionicons name={item.state.bookmarked ? "bookmark" : "bookmark-outline"} size={24} color={item.state.bookmarked ? c.primary : c.muted} />
        </Pressable> : null}
      </View>
    );
  };
  return (
    <View style={s.screen}>
      <FlatList
        data={shown}
        keyExtractor={(i) => stateKey(i.kind, i.id)}
        renderItem={({ item }) => <Row item={item} />}
        ListHeaderComponent={
          <View>
            <View style={{ flexDirection: "row", marginBottom: 8 }}>
              <Chipbtn label="Read" on={mode === "read"} press={() => setMode("read")} />
              <Chipbtn label="Listen" on={mode === "listen"} press={() => setMode("listen")} />
            </View>
            {mode === "listen" ? <ListenSummary lang={lang} /> : null}
            {resume ? (
              <Pressable style={[s.card, { borderColor: c.primary }]} accessibilityRole="button" accessibilityLabel={`${mode === "listen" ? "Continue listening to" : "Continue reading"} ${resume.title}`} onPress={() => open(resume)}>
                <Text style={s.section}>{mode === "listen" ? "Continue listening" : "Continue reading"}</Text>
                <Text style={s.h2} numberOfLines={2}>{resume.title}</Text>
                <Text style={s.muted}>{Math.round(progressOf(resume.state) * 100)}% {mode === "listen" ? "heard" : "read"}</Text>
              </Pressable>
            ) : null}
            {recent.length ? <Text style={s.muted}>{mode === "listen" ? "Recently played" : "Recently read"}: {recent.map((i) => i.title).join(" · ")}</Text> : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 10 }}>
              {(["all", "builtin", "mine", "saved"] as const).map((k) => (
                <Chipbtn key={k} label={{ all: "All", builtin: "Built-in", mine: "My texts", saved: "Saved" }[k]} on={filter.scope === k} press={() => setFilter({ ...filter, scope: k })} />
              ))}
            </View>
            {fx.topics.length || fx.levels.length ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                {fx.topics.map((t) => <Chipbtn key={t.slug} label={t.title} on={filter.topic === t.slug} press={() => setFilter({ ...filter, topic: filter.topic === t.slug ? null : t.slug })} />)}
                {fx.levels.map((l) => <Chipbtn key={l} label={l} on={filter.level === l} press={() => setFilter({ ...filter, level: filter.level === l ? null : l })} />)}
              </View>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {(["any", "new", "inProgress", "done"] as const).map((k) => (
                <Chipbtn key={k} label={{ any: "Any progress", new: "Not started", inProgress: "In progress", done: "Finished" }[k]} on={filter.status === k} press={() => setFilter({ ...filter, status: k })} />
              ))}
            </View>
            {!hasBuiltIn ? <Text style={[s.muted, { marginTop: 8 }]}>No built-in readings are installed yet. They arrive as reading packs after a person has reviewed them; until then you can read your own texts.</Text> : null}
            <Button label="Paste text" onPress={() => setAdding(true)} />
            <Button label="Import a .txt file" kind="plain" onPress={() => void importTxt()} />
            <Button label="Import a reading pack" kind="plain" onPress={() => void importPack()} />
            {mode === "listen" ? <Button label="Import an audio pack" kind="plain" onPress={() => void importAudio()} /> : null}
            {note ? <Text style={[s.muted, { marginTop: 8 }]}>{note}</Text> : null}
            {err ? <Text style={s.err}>{err}</Text> : null}
            {rIssues.length ? <Text style={[s.muted, { marginTop: 8 }]}>Skipped {rIssues.length} reading pack(s): {rIssues[0].message}</Text> : null}
          </View>
        }
        ListEmptyComponent={<Text style={[s.muted, { marginTop: 24 }]}>{items.length ? "Nothing matches these filters." : "No texts yet. Paste an article, a message or a lesson you want to read."}</Text>}
      />
    </View>
  );
}
