import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, ScrollView, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { Chip, IconBtn, SpeedRow, VoiceNotice } from "@/components/ListenControls";
import { useAudioPrefs, useAudioSource, usePlayer, useSpeech } from "@/components/useListenPlayer";
import { useTranscript } from "@/components/useTranscript";
import { native, recordingPath, recordingsDir, removeRecordingFile } from "@/lib/audio/platform";
import { File } from "expo-file-system";
import { addRecording, allRecordings, deleteAllRecordings, deleteRecording, Kind, Recording, recordActivity, recordingsFor } from "@/lib/listening";
import { uuid4 } from "@/lib/logic";
import { Button } from "@/lib/ui";
import { useUi } from "@/lib/theme";

type Perm = "unknown" | "granted" | "denied" | "blocked";

export default function ShadowScreen() {
  const { id, pack, kind } = useLocalSearchParams<{ id: string; pack?: string; kind?: string }>();
  const k: Kind = kind === "text" ? "text" : "pack";
  const { state } = useApp();
  const { c, s } = useUi();
  const tr = useTranscript(k, id, pack);
  const { prefs: ap, update: setAp } = useAudioPrefs();
  const lang = tr?.lang;
  const speech = useSpeech(lang, lang ? ap.voice[lang] : null);
  const src = useAudioSource(tr);
  const items = src.items;
  const { usable, act } = usePlayer(lang, items, speech, ap.rate);
  const [index, setIndex] = useState(0);
  const [perm, setPerm] = useState<Perm>("unknown");
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [list, setList] = useState<Recording[]>([]);
  const [playing, setPlaying] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showText, setShowText] = useState(true);
  const opened = useRef(new Date());
  const recSeconds = useRef(0);
  const fileRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (state.status === "ready" && tr) setList(await recordingsFor(state.user, k, tr.id, index));
  }, [state, tr, k, index]);
  useEffect(() => { void refresh(); }, [refresh]);
  // A recording file with no row (the app was killed mid-recording) is removed so nothing lingers on the phone.
  useEffect(() => {
    if (state.status !== "ready") return;
    void (async () => {
      try {
        const dir = recordingsDir();
        if (!dir.exists) return;
        const known = new Set((await allRecordings(state.user)).map((r) => r.fileName));
        for (const f of dir.list()) if (f instanceof File && !known.has(f.name) && f.name !== fileRef.current) f.delete();
      } catch { /* best effort */ }
    })();
  }, [state]);
  // Reading the permission state never prompts. Only the Record button asks.
  useEffect(() => { void native.micStatus().then((m) => setPerm(m.granted ? "granted" : "unknown")); }, []);
  useEffect(() => {
    if (!recording) return;
    const h = setInterval(() => { void native.recStatus().then((r) => { setElapsed(r.elapsedMs); if (!r.recording) setRecording(false); }); }, 250);
    return () => clearInterval(h);
  }, [recording]);
  // Leaving the screen ends a recording (the native side also ends it when the app goes to the background).
  useEffect(() => () => {
    void native.recStop().catch(() => undefined);
    void native.playerStop().catch(() => undefined);
    if (state.status === "ready" && tr) void recordActivity(state.user, "shadowing", tr.lang, opened.current, recSeconds.current);
  }, [state, tr]);
  // The native side ends a recording by itself when the app goes to the background (no background recording). Keep what was said.
  const finishRef = useRef<(ms: number, path: string | null, why?: string) => Promise<void>>(async () => {});
  useEffect(() => native.on("onRecordingStopped", (e: any) => { void finishRef.current(Number(e?.durationMs ?? 0), e?.path ?? null, e?.reason); }), []);
  useEffect(() => native.on("onPlayerDone", () => setPlaying(null)), []);

  if (state.status !== "ready" || tr === undefined || src.loading) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (tr === null || !items.length) return <View style={s.screen}><Text style={s.h1}>Nothing to practise</Text></View>;

  const sentence = items[index];
  const start = async () => {
    setMsg(null); setPlaying(null);
    await act.stop();
    let p = (await native.micStatus());
    if (!p.granted) p = await native.micRequest(); // the one place the microphone permission is requested, from a tap
    if (!p.granted) { setPerm(p.canAskAgain === false ? "blocked" : "denied"); return; }
    setPerm("granted");
    try {
      recordingsDir().create({ intermediates: true, idempotent: true });
      const name = `${uuid4()}.m4a`;
      fileRef.current = name;
      await native.recStart(recordingPath(name));
      setRecording(true); setElapsed(0);
    } catch (e: any) {
      fileRef.current = null;
      setMsg(e?.code === "E_PERMISSION" ? "The microphone permission was not granted." : "Recording could not start on this device.");
    }
  };
  const finish = async (durationMs: number, path: string | null, why?: string) => {
    setRecording(false);
    const name = fileRef.current; fileRef.current = null;
    if (!name) return;
    if (!path || durationMs < 300) { removeRecordingFile(name); setMsg("That recording was too short to keep."); return; }
    recSeconds.current += durationMs / 1000;
    await addRecording(state.user, { kind: k, id: tr.id, ord: sentence.ord, lang: tr.lang, fileName: name, durationMs });
    if (why === "background") setMsg("Recording stopped because the app went to the background. What you said so far was kept.");
    await refresh();
  };
  finishRef.current = finish;
  const stop = async () => {
    const r = await native.recStop().catch(() => ({ durationMs: 0, path: null }));
    await finish(r.durationMs, r.path);
  };
  const playRec = async (r: Recording) => {
    await act.stop();
    if (playing === r.id) { await native.playerStop(); return setPlaying(null); }
    try { setPlaying(r.id); await native.playFile(recordingPath(r.fileName), 1, 0); } catch { setPlaying(null); setMsg("That recording could not be played. It may have been removed."); }
  };
  const del = (r: Recording) => Alert.alert("Delete this recording?", "It is removed from this phone and cannot be recovered.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void deleteRecording(state.user, r.id, removeRecordingFile).then(refresh).catch(() => setMsg("Could not delete the file. Try again.")) },
  ]);
  const delAll = () => Alert.alert("Delete ALL recordings?", "Every shadowing recording on this phone is removed and cannot be recovered.", [
    { text: "Cancel", style: "cancel" },
    { text: "Delete all", style: "destructive", onPress: () => void deleteAllRecordings(state.user, removeRecordingFile).then((n) => { setMsg(`Deleted ${n} recording${n === 1 ? "" : "s"}.`); return refresh(); }).catch(() => setMsg("Some files could not be deleted. Try again.")) },
  ]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
      <Stack.Screen options={{ title: "Shadowing" }} />
      <Text style={s.h2} accessibilityRole="header">{tr.title}</Text>
      {tr.unreviewed ? <Text style={[s.muted, { fontWeight: "600" }]}>UNREVIEWED DRAFT for testing: the text has not been checked by a person.</Text> : null}
      <VoiceNotice speech={speech} lang={tr.lang} />
      <Text style={s.muted}>Listen to the sentence, record yourself saying it, then play yours back and compare by ear. There is no score: this app does not judge pronunciation. Recordings stay on this phone and are never uploaded.</Text>
      <View style={[s.card, { marginTop: 12 }]}>
        <Text style={s.muted} accessibilityLiveRegion="polite">Sentence {index + 1} of {items.length}</Text>
        {showText ? <Text style={[s.p, { fontSize: 20, lineHeight: 30 }]} selectable>{sentence.text}</Text> : <Text style={s.muted}>The text is hidden.</Text>}
        {showText && tr.flat[index]?.translation ? <Text style={s.muted}>{tr.flat[index].translation!.text}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", marginTop: 8 }}>
          <IconBtn name="chevron-back" label="Previous sentence" press={() => { setIndex(index - 1); }} disabled={index === 0 || recording} />
          <IconBtn big name="volume-high" label="Listen to the sentence" press={() => void act.playSentence(sentence.ord)} disabled={!usable || recording} />
          <IconBtn name="chevron-forward" label="Next sentence" press={() => { setIndex(index + 1); }} disabled={index >= items.length - 1 || recording} />
        </View>
        <SpeedRow rate={ap.rate} set={(r) => setAp({ rate: r })} />
        <Chip label={showText ? "Hide text" : "Show text"} press={() => setShowText(!showText)} />
      </View>

      <View style={[s.card, { marginTop: 12, borderColor: recording ? "#c62828" : c.line }]}>
        {recording ? (
          <View accessibilityLiveRegion="assertive" accessibilityLabel={`Recording, ${Math.floor(elapsed / 1000)} seconds`}>
            <Text style={{ color: "#c62828", fontWeight: "700", fontSize: 18 }}>● RECORDING {Math.floor(elapsed / 1000)}s</Text>
            <Text style={s.muted}>The microphone is on. Say the sentence, then press Stop. It stops by itself if you leave the app.</Text>
            <Button label="Stop recording" onPress={() => void stop()} />
          </View>
        ) : (
          <View>
            <Button label="Record yourself" onPress={() => void start()} />
            {perm === "unknown" ? <Text style={s.muted}>Android will ask for microphone access the first time. It is used only while you are recording.</Text> : null}
          </View>
        )}
        {perm === "denied" ? <Text style={s.err}>Microphone access was not granted, so recording is off. You can still listen, dictate and read. Press Record again to be asked once more.</Text> : null}
        {perm === "blocked" ? (
          <View>
            <Text style={s.err}>Microphone access is blocked for this app. To record, allow it in the phone's settings. Everything else keeps working.</Text>
            <Button label="Open app settings" kind="plain" onPress={() => void Linking.openSettings()} />
          </View>
        ) : null}
        {msg ? <Text style={[s.muted, { marginTop: 6 }]} accessibilityLiveRegion="polite">{msg}</Text> : null}
      </View>

      <Text style={[s.section, { marginTop: 14 }]}>Your recordings of this sentence</Text>
      {list.length ? list.map((r, i) => (
        <View key={r.id} style={[s.row, { flexDirection: "row", alignItems: "center" }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.p}>Take {list.length - i} · {(r.durationMs / 1000).toFixed(1)}s</Text>
            <Text style={s.muted}>{r.createdAt.slice(0, 16).replace("T", " ")} UTC</Text>
          </View>
          <IconBtn name={playing === r.id ? "stop" : "play"} label={playing === r.id ? "Stop playback" : "Play your recording"} press={() => void playRec(r)} />
          <IconBtn name="trash" label="Delete this recording" press={() => del(r)} />
        </View>
      )) : <Text style={s.muted}>None yet.</Text>}
      <Button label="Delete all my recordings" kind="plain" onPress={delAll} />
    </ScrollView>
  );
}
