import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { LookupSheet } from "@/components/LookupSheet";
import { Chip, IconBtn, SpeedRow, VoiceNotice } from "@/components/ListenControls";
import { useAudioPrefs, useAudioSource, usePlayer, useSpeech } from "@/components/useListenPlayer";
import { useTranscript } from "@/components/useTranscript";
import { compare, DictationResult, DictationRound, Op } from "@/lib/dictation";
import { variantTable } from "@/lib/dictationVariants";
import { attemptsFor, AttemptRow, Kind, recordActivity, saveAttempt } from "@/lib/listening";
import { candidateKeys, knownHeadwords, readTokens } from "@/lib/reader";
import { Button } from "@/lib/ui";
import { useUi } from "@/lib/theme";

const KIND_LABEL: Record<Op["kind"], string> = { match: "correct", wrong: "wrong word", missing: "missing", extra: "extra" };

export default function DictationScreen() {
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
  const { ev, usable, act } = usePlayer(lang, items, speech, ap.rate);
  const [round, setRound] = useState<DictationRound | null>(null);
  const [, bump] = useState(0);
  const [answer, setAnswer] = useState("");
  const [res, setRes] = useState<{ r: DictationResult; no: number } | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [history, setHistory] = useState<AttemptRow[]>([]);
  const [term, setTerm] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const opened = useRef(new Date());
  const typed = useRef(0);

  useEffect(() => { if (items.length && !round) setRound(new DictationRound(items)); }, [items, round]);
  const cur = round?.current;
  useEffect(() => { if (cur && usable) void act.playSentence(cur.ord); }, [cur?.ord, usable]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (state.status !== "ready" || !tr || !cur) return setHistory([]);
    void attemptsFor(state.user, k, tr.id, cur.ord).then(setHistory);
  }, [state, tr, k, cur?.ord, res]);
  useEffect(() => () => {
    if (state.status === "ready" && tr) void recordActivity(state.user, "dictation", tr.lang, opened.current, typed.current);
  }, [state, tr]);
  useEffect(() => { const h = setInterval(() => { typed.current += 1; }, 1000); return () => clearInterval(h); }, []);

  if (state.status !== "ready" || tr === undefined || src.loading || (!round && !!items.length)) return <View style={s.screen}><ActivityIndicator color={c.primary} /></View>;
  if (!round || tr === null || !items.length) return <View style={s.screen}><Text style={s.h1}>Nothing to dictate</Text></View>;

  const check = async () => {
    if (!cur || !answer.trim()) return;
    const known = tr.lang === "zh" ? await knownHeadwords(state.content, candidateKeys(cur.text)) : new Set<string>();
    const words = tr.lang === "zh" ? readTokens(cur.text, "zh", known).filter((t) => t.kind === "word" || t.kind === "unrecognized").map((t) => t.text) : undefined;
    const variantOf = tr.lang === "zh" ? await variantTable(state.content, cur.text) : undefined;
    const opt = { contractions: ap.contractions, acceptVariants: ap.acceptSimplified, variantOf, words };
    const { result, attemptNo } = round.submit(tr.lang, answer, opt);
    setRes({ r: result, no: attemptNo });
    await saveAttempt(state.user, { kind: k, id: tr.id, ord: cur.ord, lang: tr.lang, expected: cur.text, answer, accuracy: result.accuracy,
      missing: result.missing, wrong: result.wrong.map((w) => ({ expected: w.expected, answer: w.answer })), extra: result.extra });
  };
  const next = () => {
    setAnswer(""); setRes(null); setRevealed(false);
    if (!round.advance()) setDone(true); else bump((n) => n + 1);
  };
  const again = () => { setAnswer(""); setRes(null); setRevealed(false); if (cur) void act.playSentence(cur.ord); };
  const sum = round.summary();

  if (done) {
    const bad = round.incorrect;
    return (
      <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 40 }}>
        <Stack.Screen options={{ title: "Dictation" }} />
        <Text style={s.h1} accessibilityRole="header">Round finished</Text>
        <Text style={s.p}>{sum.correct} of {sum.sentences} sentences fully correct · average accuracy {sum.averageAccuracy}%</Text>
        <Text style={s.muted}>Accuracy is the share of words you wrote correctly, counted by this app's fixed rules. It is not a pronunciation score.</Text>
        {bad.length ? <Button label={`Retry the ${bad.length} sentence${bad.length === 1 ? "" : "s"} you missed`} onPress={() => { const r = round.retryIncorrect(); if (r) { setRound(r); setDone(false); setAnswer(""); setRes(null); } }} /> : <Text style={[s.p, { marginTop: 8 }]}>Every sentence was correct.</Text>}
        <Button label="Start again from the beginning" kind="plain" onPress={() => { setRound(new DictationRound(items)); setDone(false); setAnswer(""); setRes(null); }} />
      </ScrollView>
    );
  }
  const placeholder = tr.lang === "zh" ? "Type what you hear (Traditional Chinese)" : "Type what you hear";
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ title: "Dictation" }} />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <Text style={s.h2} accessibilityRole="header">{tr.title}</Text>
        {tr.unreviewed ? <Text style={[s.muted, { fontWeight: "600" }]}>UNREVIEWED DRAFT for testing: the text has not been checked by a person.</Text> : null}
        <VoiceNotice speech={speech} lang={tr.lang} />
        <Text style={s.muted} accessibilityLiveRegion="polite">Sentence {round.position + 1} of {round.size}</Text>
        <View style={{ flexDirection: "row", justifyContent: "center", marginVertical: 10 }}>
          <IconBtn big name="volume-high" label="Play the sentence again" press={() => cur && void act.playSentence(cur.ord)} disabled={!usable} />
        </View>
        <SpeedRow rate={ap.rate} set={(r) => setAp({ rate: r })} />
        {!usable ? <Text style={s.err}>Dictation needs the sentence read aloud. No usable voice was found, so it cannot start.</Text> : null}
        <TextInput style={[s.input, { minHeight: 90, textAlignVertical: "top", marginTop: 10 }]} value={answer} onChangeText={setAnswer} multiline editable={!res}
          placeholder={placeholder} placeholderTextColor={c.muted} accessibilityLabel="Your answer" autoCapitalize="none" autoCorrect={false} spellCheck={false} />
        {!res && !revealed ? (
          <View>
            <Button label="Check" onPress={() => void check()} />
            <Button label="Reveal the sentence" kind="plain" onPress={() => setRevealed(true)} />
          </View>
        ) : null}
        {revealed && !res ? (
          <View style={[s.card, { marginTop: 10 }]}>
            <Text style={s.section}>The sentence</Text>
            <Text style={[s.p, { fontSize: 20, lineHeight: 30 }]} selectable>{cur?.text}</Text>
            {tr.flat[cur!.ord]?.translation ? <Text style={s.muted}>{tr.flat[cur!.ord].translation!.text}</Text> : null}
            <Button label="Next sentence" onPress={next} />
            <Button label="Try typing it" kind="plain" onPress={() => setRevealed(false)} />
          </View>
        ) : null}
        {res ? (
          <View style={[s.card, { marginTop: 10 }]}>
            <Text style={s.h2} accessibilityLiveRegion="polite">{res.r.correct ? "Correct" : `${res.r.accuracy}% of words correct`} · attempt {res.no}</Text>
            <View style={{ marginTop: 6 }}>
              {res.r.ops.map((o, i) => (
                <Text key={i} style={[s.p, o.kind === "match" ? undefined : { fontWeight: "600" }]}>
                  {o.kind === "match" ? `✓ ${o.expected}` : o.kind === "wrong" ? `✗ wrong word: you wrote “${o.answer}”, expected “${o.expected}”${o.note ? ` (${o.note})` : ""}` : o.kind === "missing" ? `– missing: “${o.expected}”` : `+ extra: “${o.answer}”`}
                  <Text style={s.muted}>{o.kind === "match" ? "" : `  [${KIND_LABEL[o.kind]}]`}</Text>
                </Text>
              ))}
            </View>
            {res.r.notes.map((n, i) => <Text key={i} style={[s.muted, { marginTop: 4 }]}>{n}</Text>)}
            <Text style={[s.section, { marginTop: 10 }]}>The sentence</Text>
            <Text style={s.p} selectable>{cur?.text}</Text>
            {res.r.focusWords.length ? (
              <View>
                <Text style={[s.muted, { marginTop: 6 }]}>Words to review. Tap one to look it up and save it:</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{res.r.focusWords.map((w) => <Chip key={w} label={w} hint={`Look up ${w}`} press={() => setTerm(w)} />)}</View>
              </View>
            ) : null}
            {!res.r.correct ? <Button label="Try this sentence again" onPress={again} /> : null}
            <Button label={round.position >= round.size - 1 ? "Finish" : "Next sentence"} kind={res.r.correct ? "primary" : "plain"} onPress={next} />
          </View>
        ) : null}
        {history.length ? (
          <View style={{ marginTop: 12 }}>
            <Text style={s.section}>Your attempts at this sentence</Text>
            {history.map((h) => <Text key={h.id} style={s.muted}>#{h.attemptNo} · {h.accuracy}% · {h.at.slice(0, 10)}</Text>)}
          </View>
        ) : null}
        <View style={{ marginTop: 12 }}>
          <Text style={s.section}>Rules</Text>
          <Text style={s.muted}>{tr.lang === "en"
            ? "Capitals and punctuation are ignored. Contractions (don't = do not) are accepted either way unless you change that below."
            : "Punctuation and spaces are ignored. Characters are compared one by one. Simplified characters are marked wrong unless you allow them below."}</Text>
          {tr.lang === "en" ? <Chip label={ap.contractions === "accept" ? "Contractions: either way" : "Contractions: exactly as written"} hint="Toggle how contractions are compared" press={() => setAp({ contractions: ap.contractions === "accept" ? "strict" : "accept" })} />
            : <Chip label={ap.acceptSimplified ? "Simplified accepted" : "Traditional only"} hint="Toggle whether simplified characters are accepted" on={ap.acceptSimplified} press={() => setAp({ acceptSimplified: !ap.acceptSimplified })} />}
        </View>
      </ScrollView>
      <LookupSheet context={{ kind: k, id: tr.id }} term={term} lang={tr.lang} onClose={() => setTerm(null)} />
    </KeyboardAvoidingView>
  );
}
