import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";
import { LevelPicker } from "@/components/LevelPicker";
import { browseChinese, browseEnglish, englishPosAtLevel, EN_LEVELS, EnLevel, levelCounts } from "@/lib/learn";
import { lessonLevelText, listLessons, PackLesson } from "@/lib/learningPack";
import { savedRefs } from "@/lib/learn";
import { pickPackFiles, clearPackPick } from "@/lib/packPick";
import { installLearningPack } from "@/lib/learningPacks";

type Row = { id: string; lemma: string; sub: string };
const INITIALS = "abcdefghijklmnopqrstuvwxyz".split("");
const MAX_PICKS = 20;

export default function Discover() {
  const { c, s } = useUi();
  const router = useRouter();
  const { state, settings, reload } = useApp();
  const lang = settings?.mode ?? "en";
  const [level, setLevel] = useState<EnLevel>((settings?.levelEn as EnLevel) ?? "A1");
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [pos, setPos] = useState<string | null>(null);
  const [posList, setPosList] = useState<{ pos: string; n: number }[]>([]);
  const [initial, setInitial] = useState("b");
  const [showAll, setShowAll] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [lessons, setLessons] = useState<(PackLesson & { packId: string })[]>([]);
  const [themeMsg, setThemeMsg] = useState<string | null>(null);

  const ready = state.status === "ready";
  useFocusEffect(useCallback(() => {
    if (state.status !== "ready") return;
    void (async () => {
      setSaved(await savedRefs(state.user, lang));
      const all: (PackLesson & { packId: string })[] = [];
      for (const p of state.learning) for (const l of await listLessons(p.db, lang)) all.push({ ...l, packId: p.manifest.packId });
      setLessons(all);
    })();
  }, [state, lang]));
  useEffect(() => {
    if (state.status !== "ready" || lang !== "en") return;
    void levelCounts(state.content).then((r) => setCounts(Object.fromEntries(EN_LEVELS.map((l) => [l, r[l].count]))));
  }, [state, lang]);
  useEffect(() => { if (state.status === "ready" && lang === "en") void englishPosAtLevel(state.content, level).then(setPosList); setPos(null); }, [state, lang, level]);

  const fetchPage = useCallback(async (after: string | null) => {
    if (state.status !== "ready") return;
    setBusy(true);
    try {
      if (lang === "en") {
        const p = await browseEnglish(state.content, { level, pos: pos ?? undefined, after, limit: 40 });
        setRows((r) => (after ? [...r, ...p.items.map((x) => ({ id: x.id, lemma: x.lemma, sub: x.pos ?? "" }))] : p.items.map((x) => ({ id: x.id, lemma: x.lemma, sub: x.pos ?? "" }))));
        setNext(p.next);
      } else {
        const p = await browseChinese(state.content, { initial, showAll, after, limit: 40 });
        const map = (x: { id: string; lemma: string; reading: string }) => ({ id: x.id, lemma: x.lemma, sub: x.reading });
        setRows((r) => (after ? [...r, ...p.items.map(map)] : p.items.map(map)));
        setNext(p.next);
      }
    } finally { setBusy(false); }
  }, [state, lang, level, pos, initial, showAll]);
  useEffect(() => { setRows([]); setNext(null); void fetchPage(null); }, [fetchPage]);

  const importPack = async () => {
    if (state.status !== "ready") return;
    setThemeMsg(null);
    try {
      const { files } = await pickPackFiles();
      if (!files.length) { setThemeMsg("No file was selected. Long-press manifest.json, tap the other file too, then press Select."); return; }
      const m = await installLearningPack(files, state.pack);
      setThemeMsg(`Installed ${m.packId} ${m.packVersion}.`);
      await reload();
    } catch (e: any) { setThemeMsg(String(e?.message ?? e)); } finally { clearPackPick(); }
  };

  if (!ready) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  const header = (
    <View>
      {lang === "en" ? (
        <>
          <Text style={s.section}>Start a lesson</Text>
          <LevelPicker value={level} onChange={(v) => setLevel(v as EnLevel)} counts={counts} />
          <Text style={[s.muted, { marginTop: 8 }]}>Levels: A1–B2 CEFR-J, C1–C2 Octanove. Definitions are not in the dictionary yet, so lessons show level and part of speech and ask you to recall spelling.</Text>
          <Button label={`Start a ${level} lesson (up to 10 new words)`} onPress={() => router.push({ pathname: "/lesson", params: { kind: "level", level } } as any)} />
        </>
      ) : (
        <>
          <Text style={s.section}>Pick words to learn</Text>
          <Text style={s.muted}>Chinese entries have pinyin and meanings (CC-CEDICT) but no level or frequency data, so the list is alphabetical by pinyin, not by difficulty. Tick up to {MAX_PICKS} words and start a lesson.</Text>
          <FlatList horizontal data={INITIALS} keyExtractor={(x) => x} showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }} contentContainerStyle={{ gap: 6 }}
            renderItem={({ item }) => (
              <Pressable accessibilityRole="button" accessibilityLabel={`Pinyin ${item}`} accessibilityState={{ selected: item === initial }} onPress={() => setInitial(item)}
                style={{ minWidth: 44, minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: item === initial ? c.primary : c.chip }}>
                <Text style={{ color: item === initial ? c.onPrimary : c.text, fontSize: 16, fontWeight: "600" }}>{item}</Text>
              </Pressable>
            )} />
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: showAll }} onPress={() => setShowAll(!showAll)} style={{ minHeight: 44, justifyContent: "center" }}>
            <Text style={s.muted}>{showAll ? "☑" : "☐"} Also show surnames, variants and cross-references</Text>
          </Pressable>
          {picks.length ? <Button label={`Start lesson with ${picks.length} ${picks.length === 1 ? "word" : "words"}`} onPress={() => router.push({ pathname: "/lesson", params: { kind: "picks", ids: picks.join(",") } } as any)} /> : null}
        </>
      )}
      <Text style={s.section}>Themes</Text>
      {lessons.length ? lessons.map((l) => (
        <Pressable key={l.packId + l.id} accessibilityRole="button" style={s.card}
          onPress={() => router.push({ pathname: "/lesson", params: { kind: "pack", pack: l.packId, lesson: l.id, title: l.title } } as any)}>
          <Text style={s.h2}>{l.title}</Text>
          <Text style={s.muted}>{[`${l.items} words`, lessonLevelText(l)].filter(Boolean).join(" · ")}</Text>
        </Pressable>
      )) : (
        <View style={s.card}>
          <Text style={s.h2}>No theme lessons installed</Text>
          <Text style={[s.muted, { marginTop: 4 }]}>Theme lessons come from learning packs whose content has been reviewed by a person. None is bundled yet: the starter lists are still waiting for review. If you have a reviewed pack file, you can import it.</Text>
          {themeMsg ? <Text style={s.muted}>{themeMsg}</Text> : null}
          <Button kind="plain" label="Import a learning pack" onPress={importPack} />
        </View>
      )}
      {state.learningIssues.length ? <Text style={s.muted}>Skipped {state.learningIssues.length} learning pack(s): {state.learningIssues[0].message}</Text> : null}
      <Text style={s.section}>{lang === "en" ? `Browse level ${level}` : `Browse "${initial}"`}</Text>
      {lang === "en" && posList.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
          {[null, ...posList.map((p) => p.pos)].map((p) => (
            <Pressable key={p ?? "all"} accessibilityRole="button" accessibilityState={{ selected: pos === p }} onPress={() => setPos(p)}
              style={{ minHeight: 40, paddingHorizontal: 12, borderRadius: 12, justifyContent: "center", backgroundColor: pos === p ? c.primary : c.chip }}>
              <Text style={{ color: pos === p ? c.onPrimary : c.text }}>{p ?? "all"}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {lang === "en" ? <Text style={s.muted}>Alphabetical within the level.</Text> : null}
    </View>
  );
  return (
    <FlatList style={s.screen} data={rows} keyExtractor={(r) => r.id} ListHeaderComponent={header}
      onEndReachedThreshold={0.5} onEndReached={() => { if (next && !busy) void fetchPage(next); }}
      ListEmptyComponent={busy ? <ActivityIndicator color={c.primary} /> : <Text style={s.muted}>No words to show here.</Text>}
      renderItem={({ item }) => {
        const on = picks.includes(item.id);
        return (
          <View style={[s.row, { flexDirection: "row", alignItems: "center" }]}>
            {lang === "zh" ? (
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`Pick ${item.lemma}`} disabled={saved.has(item.id)}
                onPress={() => setPicks(on ? picks.filter((x) => x !== item.id) : picks.length < MAX_PICKS ? [...picks, item.id] : picks)}
                style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ fontSize: 22, color: saved.has(item.id) ? c.muted : c.primary }}>{saved.has(item.id) ? "✓" : on ? "☑" : "☐"}</Text>
              </Pressable>
            ) : null}
            <Pressable style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={`Open ${item.lemma}`} onPress={() => router.push({ pathname: "/word/[id]", params: { id: item.id } })}>
              <Text style={s.lemma}>{item.lemma}</Text>
              <View style={{ flexDirection: "row" }}>{item.sub ? <Chip text={item.sub} /> : null}{lang === "en" && saved.has(item.id) ? <Chip text="saved" /> : null}</View>
            </Pressable>
          </View>
        );
      }}
    />
  );
}
