import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { pickPackFiles, clearPackPick } from "@/lib/packPick";
import { useFocusEffect } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { listAllPacks } from "@/lib/packList";
import { detectKind, formatBytes, KIND_TEXT, missingNeeds, olderVersions, removalWarning, sortRows, statusText, type PackKind, type PackRow } from "@/lib/packManager";
import { installReadingPack, removeReadingPack } from "@/lib/readingPacks";
import { installAudioPack, removeAudioPack } from "@/lib/audioPacks";
import { installGrammarPack, removeGrammarPack } from "@/lib/grammarPacks";
import { installCurriculumPack, removeCurriculumPack } from "@/lib/curriculumPacks";
import { bundleText } from "@/lib/packBundle";
import { importBundle, isZip } from "@/lib/packBundles";
import { useUi } from "@/lib/theme";
import { Button, Chip } from "@/lib/ui";

const remove = (r: PackRow) => ({ reading: removeReadingPack, audio: removeAudioPack, grammar: removeGrammarPack, curriculum: removeCurriculumPack }[r.kind])(r.packId, r.version);

/** One place for every content pack: list, import (any kind, detected from the manifest), update, remove. Learning history is never part of a pack. */
export default function Packs() {
  const { state, reload } = useApp();
  const { c, s } = useUi();
  const [data, setData] = useState<{ rows: PackRow[]; issues: string[] } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<ScrollView>(null);
  useEffect(() => { if (note) scroller.current?.scrollTo({ y: 0, animated: true }); }, [note]); // the message is at the top, the Import button at the bottom
  const load = useCallback(async () => { setData(await listAllPacks()); }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const finish = async () => { await load(); await reload(); };
  const importPack = async () => {
    setNote(null);
    let handedOff = false; // the picked copies must outlive this call while the Replace dialog or the install is still using them
    try {
      setBusy(true);
      const { files: picked, names } = await pickPackFiles();
      if (!picked.length) { setNote("No file was selected. Tap the .zip file that holds the packs."); setBusy(false); return; }
      if (picked.length === 1 && (await isZip(picked[0]))) {
        const done = await importBundle(picked[0], state.status === "ready" ? state.pack : null);
        await finish(); // before the message: loading the new content takes a moment, and the message says it is ready
        setNote(bundleText(done));
        return;
      }
      const mf = picked.find((f) => f.name === "manifest.json");
      if (!mf) throw new Error(`Selected: ${names.join(", ")}. Choose one .zip file, or manifest.json together with its .sqlite file.`);
      const text = await mf.text();
      const kind: PackKind = detectKind(text);
      const exists = (data?.rows ?? []).find((x) => x.kind === kind && x.packId === JSON.parse(text).packId && x.version === JSON.parse(text).packVersion);
      const go = async (replace: boolean) => {
        try {
          const m: any = kind === "reading" ? await installReadingPack(picked, state.status === "ready" ? state.pack : ({} as any), replace)
            : kind === "audio" ? await installAudioPack(picked, replace) : kind === "grammar" ? await installGrammarPack(picked, replace) : await installCurriculumPack(picked, replace);
          setNote(`Installed ${KIND_TEXT[kind]} pack ${m.packId} ${m.packVersion}${m.fixture ? " (PREVIEW: unreviewed, for testing only)" : ""}. ${exists ? "The previous copy was kept until this one was fully verified." : ""}`);
          await finish();
          const fresh = (await listAllPacks()).rows;
          const me = fresh.find((x) => x.kind === kind && x.packId === m.packId && x.version === m.packVersion);
          const old = me ? olderVersions(me, fresh) : [];
          if (old.length) Alert.alert("Remove older versions?", `${old.map((o) => `${o.packId} ${o.version}`).join(", ")} ${old.length === 1 ? "is" : "are"} replaced by the new version. Your learning history is kept.`, [
            { text: "Keep them", style: "cancel" }, { text: "Remove", onPress: () => void (async () => { old.forEach(remove); await finish(); })() }]);
        } catch (e: any) { setNote(String(e?.message ?? e)); } finally { clearPackPick(); }
      };
      handedOff = true;
      if (exists) Alert.alert("Replace the installed pack?", `${exists.packId} ${exists.version} is already installed. The new file is fully checked first; the installed copy is only replaced when it passes, and restored if anything goes wrong.`, [
        { text: "Cancel", style: "cancel", onPress: () => clearPackPick() }, { text: "Replace", onPress: () => void go(true) }], { onDismiss: () => clearPackPick() });
      else await go(false);
    } catch (e: any) { setNote(String(e?.message ?? e)); } finally { setBusy(false); if (!handedOff) clearPackPick(); }
  };
  const ask = (r: PackRow, all: PackRow[]) => Alert.alert(`Remove ${r.packId} ${r.version}?`, removalWarning(r, all), [
    { text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void (async () => { try { remove(r); setNote(`Removed ${r.packId} ${r.version}.`); } catch (e: any) { setNote(String(e?.message ?? e)); } await finish(); })() }]);
  const rows = sortRows(data?.rows ?? []);
  const total = rows.reduce((t, r) => t + r.bytes, 0);
  return (
    <ScrollView ref={scroller} style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Text style={s.muted}>Content packs hold lessons, passages, audio and units. They are separate from your learning history, so removing or replacing a pack never deletes your words, progress or mistakes. Everything works offline.</Text>
      {note ? <Text style={[s.muted, { marginTop: 8 }]} accessibilityLiveRegion="polite">{note}</Text> : null}
      {data === null ? <Text style={[s.muted, { marginTop: 12 }]}>Loading…</Text> : (
        <>
          <Text style={[s.section]}>{rows.length} installed · {formatBytes(total)}</Text>
          {rows.length === 0 ? <View style={s.card}><Text style={s.p}>No content packs are installed. Import one below. Dictionary and flashcard packs are managed in the Library tab.</Text></View> : null}
          {rows.map((r) => {
            const miss = missingNeeds(r, rows);
            return (
              <View key={`${r.kind}:${r.packId}:${r.version}`} style={s.card}>
                <Text style={s.h2}>{r.packId}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 4 }}>
                  <Chip text={KIND_TEXT[r.kind]} /><Chip text={r.version} /><Chip text={r.languages.map((l) => (l === "zh" ? "繁體中文" : "English")).join(" + ")} /><Chip text={formatBytes(r.bytes)} />{r.fixture ? <Chip text="PREVIEW" /> : null}
                </View>
                <Text style={[s.p, { marginTop: 4 }]}>{r.coverage}</Text>
                <Text style={s.muted}>{statusText(r)}</Text>
                {r.needs.length ? <Text style={s.muted}>Uses: {r.needs.map((n) => `${n.kind} ${n.packId}`).join(", ")}</Text> : null}
                {miss.length ? <Text style={s.err}>Not installed: {miss.join(", ")}. Parts that need it show as unavailable.</Text> : null}
                <Button kind="plain" label="Remove this pack" onPress={() => ask(r, rows)} />
              </View>
            );
          })}
          {data.issues.map((i, k) => <Text key={k} style={s.err}>Cannot be used: {i}</Text>)}
          {data.issues.length ? <Text style={s.muted}>A damaged or half-installed pack is cleaned up automatically the next time the app starts; importing it again is safe.</Text> : null}
        </>
      )}
      {busy ? <Text style={[s.muted, { marginTop: 8 }]} accessibilityLiveRegion="polite">Reading and checking the selected files…</Text> : null}
      <Button label="Import a pack" onPress={() => void importPack()} />
      <Text style={s.muted}>Choose one .zip file: every pack in it is checked and installed in the right order. You can also select manifest.json and its .sqlite file together. A new version is installed next to the old one and the old one is only removed when you say so.</Text>
    </ScrollView>
  );
}
