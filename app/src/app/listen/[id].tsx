import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { LookupSheet } from "@/components/LookupSheet";
import { ParaText, ReadSentence, SentenceSheet, useReaderData, useReaderPrefs } from "@/components/Reader";
import { Chip, IconBtn, SpeedRow, VoiceNotice } from "@/components/ListenControls";
import { useAudioPrefs, useAudioSource, usePlayer, useSpeech } from "@/components/useListenPlayer";
import { useTranscript } from "@/components/useTranscript";
import { countPlay, getListening, Kind, recordActivity, saveListeningPosition } from "@/lib/listening";
import type { Repeat } from "@/lib/audio/player";
import { Button } from "@/lib/ui";
import { useUi } from "@/lib/theme";

export default function ListenScreen() {
  const { id, pack, kind } = useLocalSearchParams<{ id: string; pack?: string; kind?: string }>();
  const k: Kind = kind === "text" ? "text" : "pack";
  const { state } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const tr = useTranscript(k, id, pack);
  const { prefs: reader } = useReaderPrefs();
  const { prefs: ap, update: setAp } = useAudioPrefs();
  const lang = tr?.lang;
  const speech = useSpeech(lang, lang ? ap.voice[lang] : null);
  const src = useAudioSource(tr);
  const items = src.items;
  const { ev, usable, act } = usePlayer(lang, items, speech, ap.rate);
  const data = useReaderData(tr?.paras ?? [], lang ?? "en", reader.highlight);
  const [term, setTerm] = useState<string | null>(null);
  const [selWord, setSelWord] = useState<string | null>(null);
  const [sentence, setSentence] = useState<ReadSentence | null>(null);
  const [repeat, setRepeatState] = useState<Repeat>({ mode: "off" });
  const [a, setA] = useState<number | null>(null);
  const [b, setB] = useState<number | null>(null);
  const [single, setSingle] = useState(false);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const list = useRef<FlatList<any>>(null);
  const opened = useRef(new Date());
  const listened = useRef(0);

  useEffect(() => {
    if (state.status !== "ready" || !tr) return;
    void getListening(state.user, k, tr.id).then((st) => setResumeAt(Math.min(st.position, Math.max(0, tr.flat.length - 1))));
  }, [state, tr, k]);
  const index = Math.min(ev.index, Math.max(0, items.length - 1));
  const cur = tr?.flat[index];

  // Listening time: counted only while audio is actually playing.
  useEffect(() => {
    if (ev.state !== "playing") return;
    const h = setInterval(() => { listened.current += 1; }, 1000);
    return () => clearInterval(h);
  }, [ev.state]);
  // Position: the sentence reached is saved as it changes, so a restart resumes there.
  useEffect(() => {
    if (state.status !== "ready" || !tr || ev.state === "idle") return;
    void saveListeningPosition(state.user, k, tr.id, tr.lang, ev.state === "ended" ? items.length : index, items.length);
  }, [state, tr, k, ev.state, index, items.length]);
  useEffect(() => () => {
    if (state.status === "ready" && tr) void recordActivity(state.user, "listening", tr.lang, opened.current, listened.current, k, tr.id);
  }, [state, tr, k]);
  // Keep the playing sentence in view.
  useEffect(() => {
    if (cur && ev.state === "playing") list.current?.scrollToIndex({ index: cur.pi, animated: true, viewPosition: 0.3 });
  }, [cur?.pi, ev.state]);

  if (state.status !== "ready" || tr === undefined || src.loading || (tr && (!data.tokens || data.tokens.length !== tr.paras.length)))
    return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (tr === null) return <View style={s.screen}><Text style={s.h1}>Not found</Text><Text style={s.muted}>It may have been deleted, or its reading pack removed.</Text></View>;
  if (!items.length) return <View style={s.screen}><Text style={s.h1}>{tr.title}</Text><Text style={s.muted}>There is no text to listen to.</Text></View>;

  const play = () => {
    if (ev.state === "paused") return void act.resume();
    if (state.status === "ready" && ev.state !== "playing") void countPlay(state.user, k, tr.id, tr.lang, items.length);
    void act.playFrom(ev.state === "ended" || ev.state === "idle" ? (ev.state === "ended" ? 0 : resumeAt ?? 0) : index, !single);
  };
  const setRepeat = (r: Repeat) => { setRepeatState(r); act.setRepeat(r); };
  const abOn = repeat.mode === "range";
  const setPoint = (which: "a" | "b") => {
    const na = which === "a" ? index : a, nb = which === "b" ? index : b;
    if (which === "a") setA(index); else setB(index);
    if (na !== null && nb !== null && na <= nb) setRepeat({ mode: "range", a: na, b: nb });
  };
  const clearAb = () => { setA(null); setB(null); setRepeat({ mode: "off" }); };
  const playing = ev.state === "playing";
  const unreviewedNote = tr.unreviewed ? "UNREVIEWED DRAFT for testing: no person has checked this text yet." : null;
  const sid = cur ? `${cur.pi}:${cur.si}` : null;
  const ordOf = (spid: string) => tr.flat.find((f) => `${f.pi}:${f.si}` === spid)?.ord ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: "Listen", headerBackTitle: "Back" }} />
      <FlatList
        ref={list}
        data={tr.paras}
        keyExtractor={(p) => p.key}
        contentContainerStyle={{ padding: 20, paddingBottom: 24 }}
        onScrollToIndexFailed={() => {}}
        ListHeaderComponent={
          <View style={{ marginBottom: 12 }}>
            <Text style={s.h1} accessibilityRole="header">{tr.title}</Text>
            {tr.subtitle ? <Text style={s.muted}>{tr.subtitle}</Text> : null}
            {unreviewedNote ? <Text style={[s.muted, { marginTop: 4, fontWeight: "600" }]}>{unreviewedNote}</Text> : null}
            {src.availability !== "full" ? <VoiceNotice speech={speech} lang={tr.lang} /> : null}
            {src.provenance ? <Text style={[s.muted, { marginBottom: 8, fontWeight: src.provenance.startsWith("PREVIEW") ? "600" : "400" }]}>{src.provenance}{src.availability === "partial" ? " Sentences without a recording use your device's voice." : ""}</Text> : null}
          </View>
        }
        ListEmptyComponent={null}
        renderItem={({ item, index: pi }) =>
          ap.transcript && data.tokens![pi] ? (
            <ParaText para={item} pi={pi} tokens={data.tokens![pi]} states={data.states} lang={tr.lang} prefs={reader} selWord={selWord} selSentence={sid}
              onWord={(wid, t) => { setSelWord(wid); setTerm(t); }}
              onSentence={(spid, sent) => { if (usable) { setSingle(false); void act.playFrom(ordOf(spid), true); } else setSentence(sent); }} />
          ) : null}
        extraData={[data.states, reader, selWord, sid, ap.transcript]}
        ListFooterComponent={
          !ap.transcript ? (
            <View style={[s.card, { alignItems: "center" }]}>
              <Text style={s.h2}>Sentence {index + 1} of {items.length}</Text>
              <Text style={s.muted}>The transcript is hidden. Show it to read along or look words up.</Text>
            </View>
          ) : (
            <Text style={[s.muted, { marginTop: 8 }]}>Press and hold a sentence to play from it. Tap a word to look it up and save it for review.</Text>
          )}
      />
      <View style={{ backgroundColor: c.surface, padding: 12, borderTopWidth: 1, borderColor: c.line }}>
        <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center" }}>
          <IconBtn name="play-skip-back" label="Previous sentence" press={() => act.previous()} disabled={!usable || index === 0} />
          <IconBtn name="refresh" label="Replay this sentence" press={() => act.replay()} disabled={!usable} />
          <IconBtn big name={playing ? "pause" : "play"} label={playing ? "Pause" : ev.state === "paused" ? "Resume" : ev.state === "ended" ? "Play again" : "Play"} press={playing ? () => act.pause() : play} disabled={!usable} />
          <IconBtn name="stop" label="Stop" press={() => act.stop()} disabled={!usable || ev.state === "idle"} />
          <IconBtn name="play-skip-forward" label="Next sentence" press={() => act.next()} disabled={!usable || index >= items.length - 1} />
        </View>
        <Text style={[s.muted, { textAlign: "center", marginTop: 4 }]} accessibilityLiveRegion="polite">
          {ev.state === "unavailable" ? `Can't play: ${ev.reason ?? "no voice"}` : `Sentence ${index + 1} of ${items.length}${playing ? " · playing" : ev.state === "paused" ? " · paused" : ""}`}
        </Text>
        <SpeedRow rate={ap.rate} set={(r) => setAp({ rate: r })} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
          <Chip label={single ? "One sentence" : "Continuous"} hint={single ? "Playing one sentence at a time. Switch to continuous." : "Playing continuously. Switch to one sentence at a time."} on={single} press={() => setSingle(!single)} />
          <Chip label="Repeat" hint="Repeat this sentence" on={repeat.mode === "one"} press={() => setRepeat(repeat.mode === "one" ? { mode: "off" } : { mode: "one" })} />
          <Chip label={a === null ? "A" : `A ${a + 1}`} hint="Set the start of an A to B repeat here" on={a !== null} press={() => setPoint("a")} />
          <Chip label={b === null ? "B" : `B ${b + 1}`} hint="Set the end of an A to B repeat here" on={b !== null} press={() => setPoint("b")} />
          {a !== null || b !== null || abOn ? <Chip label="Clear A-B" press={clearAb} /> : null}
          <Chip label={ap.transcript ? "Hide text" : "Show text"} hint={ap.transcript ? "Hide the transcript" : "Show the transcript"} press={() => setAp({ transcript: !ap.transcript })} />
        </View>
        <View style={{ flexDirection: "row" }}>
          <View style={{ flex: 1 }}><Button label="Dictation" kind="plain" onPress={() => router.push({ pathname: "/dictation", params: { id: tr.id, pack: tr.packId, kind: k } } as any)} /></View>
          <View style={{ flex: 1 }}><Button label="Shadowing" kind="plain" onPress={() => router.push({ pathname: "/shadow", params: { id: tr.id, pack: tr.packId, kind: k } } as any)} /></View>
        </View>
      </View>
      <LookupSheet context={{ kind: k, id: tr.id }} term={term} lang={tr.lang} onChanged={data.refresh} onClose={() => { setTerm(null); setSelWord(null); }} />
      <SentenceSheet sentence={sentence} source={k} unreviewed={tr.unreviewed} onClose={() => setSentence(null)} />
    </View>
  );
}
