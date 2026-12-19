import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useApp } from "@/lib/AppContext";
import { candidateKeys, knownHeadwords, Lang, ReadToken, readTokens } from "@/lib/reader";
import { VocabState, wordStates, STATE_LABEL } from "@/lib/vocabState";
import { FONT_STEPS, loadPrefs, ReaderPrefs, readerMetrics, savePrefs, SPACINGS, DEFAULT_PREFS } from "@/lib/readerPrefs";
import { Palette, useUi } from "@/lib/theme";

export type ReadSentence = { text: string; translation?: { text: string; lang: string; evidence: string } | null };
export type ReadPara = { key: string; start: number; sentences: ReadSentence[] };

/** Tokens per paragraph/sentence plus the learner's state for each word. `refresh` re-reads the states after a save or "known". */
export function useReaderData(paras: ReadPara[], lang: Lang, highlight: boolean) {
  const { state } = useApp();
  const [tokens, setTokens] = useState<ReadToken[][][] | null>(null);
  const [states, setStates] = useState<Map<string, VocabState>>(new Map());
  const [tick, setTick] = useState(0);
  const joined = useMemo(() => paras.map((p) => p.sentences.map((s) => s.text).join("\n")).join("\n"), [paras]);
  useEffect(() => {
    if (state.status !== "ready") return;
    let live = true;
    void (async () => {
      const known = lang === "zh" ? await knownHeadwords(state.content, candidateKeys(joined)) : new Set<string>();
      const t = paras.map((p) => p.sentences.map((s) => readTokens(s.text, lang, known)));
      if (!live) return;
      setTokens(t);
    })();
    return () => { live = false; };
  }, [state, paras, lang, joined]);
  useEffect(() => {
    if (state.status !== "ready" || !tokens || !highlight) return setStates(new Map());
    let live = true;
    void (async () => {
      const keys = [...new Set(tokens.flat(2).filter((x) => x.kind === "word" && x.key).map((x) => x.key!))];
      const m = await wordStates(state.content, state.user, lang, keys);
      if (live) setStates(m);
    })();
    return () => { live = false; };
  }, [state, tokens, lang, highlight, tick]);
  return { tokens, states, refresh: useCallback(() => setTick((n) => n + 1), []) };
}

export function useReaderPrefs() {
  const { state } = useApp();
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS);
  useEffect(() => { if (state.status === "ready") void loadPrefs(state.user).then(setPrefs); }, [state]);
  const update = useCallback((p: Partial<ReaderPrefs>) => {
    setPrefs((cur) => ({ ...cur, ...p }));
    if (state.status === "ready") void savePrefs(state.user, p);
  }, [state]);
  return { prefs, update };
}

export const stateStyle = (st: VocabState | undefined, c: Palette) => {
  switch (st) {
    case "unknown": return { textDecorationLine: "underline" as const };
    case "saved": return { backgroundColor: c.sel };
    case "learning": return { backgroundColor: c.chip, color: c.accent, fontWeight: "600" as const };
    case "unrecognized": return { color: c.muted };
    default: return undefined; // known: plain text
  }
};

export function ParaText({ para, pi, tokens, states, lang, prefs, selWord, selSentence, onWord, onSentence }: {
  para: ReadPara; pi: number; tokens: ReadToken[][]; states: Map<string, VocabState>; lang: Lang; prefs: ReaderPrefs;
  selWord: string | null; selSentence: string | null; onWord: (id: string, term: string) => void; onSentence: (id: string, s: ReadSentence) => void;
}) {
  const { c } = useUi();
  const m = readerMetrics(prefs, lang);
  return (
    <Text style={{ fontSize: m.fontSize, lineHeight: m.lineHeight, color: c.text, marginBottom: 14 }}>
      {para.sentences.map((sent, si) => {
        const sid = `${pi}:${si}`;
        return (
          <Text key={si} style={selSentence === sid ? { backgroundColor: c.sel } : undefined}>
            {tokens[si]?.map((t, i) => {
              if (t.kind === "plain") return t.text;
              const wid = `${sid}:${i}`;
              const st = t.kind === "unrecognized" ? "unrecognized" : prefs.highlight ? states.get(t.key!) : undefined;
              return (
                <Text key={i} suppressHighlighting onPress={() => onWord(wid, t.text)} onLongPress={() => onSentence(sid, sent)}
                  style={[prefs.highlight ? stateStyle(st, c) : undefined, selWord === wid ? { backgroundColor: c.primary, color: c.onPrimary } : undefined]}>{t.text}</Text>
              );
            })}
          </Text>
        );
      })}
    </Text>
  );
}

/** Text size, line spacing and highlighting. Each state is named (not colour alone), and highlighting can be switched off. */
export function ReaderControls({ prefs, update, lang }: { prefs: ReaderPrefs; update: (p: Partial<ReaderPrefs>) => void; lang: Lang }) {
  const { c, s } = useUi();
  const at = FONT_STEPS.indexOf(prefs.font as any);
  const Btn = ({ label, hint, on, press, disabled }: { label: string; hint: string; on?: boolean; press: () => void; disabled?: boolean }) => (
    <Pressable onPress={press} disabled={disabled} accessibilityRole="button" accessibilityLabel={hint} accessibilityState={{ selected: !!on, disabled: !!disabled }}
      style={[s.chip, { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center", opacity: disabled ? 0.4 : 1 }, on && { backgroundColor: c.sel, borderWidth: 1, borderColor: c.primary }]}>
      <Text style={[s.chipText, { fontSize: 15 }, on && { color: c.primary, fontWeight: "600" }]}>{label}</Text>
    </Pressable>
  );
  const sample = (st: VocabState, w: string) => <Text key={st} style={[{ fontSize: 16, color: c.text }, stateStyle(st, c)]}>{`${w}`}</Text>;
  return (
    <View style={[s.card, { marginBottom: 12 }]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        <Text style={[s.muted, { marginRight: 8 }]}>Text size</Text>
        <Btn label="A−" hint="Smaller text" press={() => update({ font: FONT_STEPS[Math.max(0, at - 1)] })} disabled={at <= 0} />
        <Btn label="A+" hint="Larger text" press={() => update({ font: FONT_STEPS[Math.min(FONT_STEPS.length - 1, at + 1)] })} disabled={at >= FONT_STEPS.length - 1} />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        <Text style={[s.muted, { marginRight: 8 }]}>Line spacing</Text>
        {SPACINGS.map((k) => <Btn key={k} label={k[0].toUpperCase() + k.slice(1)} hint={`${k} line spacing`} on={prefs.spacing === k} press={() => update({ spacing: k })} />)}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        <Text style={[s.muted, { marginRight: 8 }]}>Highlight words</Text>
        <Btn label="On" hint="Highlight words by what you know" on={prefs.highlight} press={() => update({ highlight: true })} />
        <Btn label="Off" hint="Turn word highlighting off" on={!prefs.highlight} press={() => update({ highlight: false })} />
      </View>
      {prefs.highlight ? (
        <Text style={[s.muted, { marginTop: 6 }]} accessibilityLabel="Highlight key: underlined is new, shaded is saved, orange is learning, plain is known, grey is not in the dictionary">
          Key: {sample("unknown", "new")} · {sample("saved", "saved")} · {sample("learning", "learning")} · known (plain) · {sample("unrecognized", "not in dictionary")}
        </Text>
      ) : null}
      <Text style={[s.muted, { marginTop: 6 }]}>Tap a word to look it up. Press and hold to select its sentence.{lang === "zh" ? " Chinese words are found by longest match in the dictionary; the split can differ from a teacher's." : ""}</Text>
    </View>
  );
}

export function SentenceSheet({ sentence, source, unreviewed, onClose }: { sentence: ReadSentence | null; source: "pack" | "text"; unreviewed?: boolean; onClose: () => void }) {
  const { c, s } = useUi();
  return (
    <Modal visible={sentence != null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)" }} onPress={onClose} accessibilityLabel="Close sentence" />
      <View style={{ backgroundColor: c.surface, padding: 20, paddingBottom: 28, borderTopLeftRadius: 20, borderTopRightRadius: 20 }}>
        <Text style={s.section}>Sentence</Text>
        <Text style={[s.p, { fontSize: 20, lineHeight: 30 }]} selectable>{sentence?.text.trim()}</Text>
        {sentence?.translation ? (
          <Text style={[s.p, { marginTop: 10 }]}><Text style={s.muted}>Translation ({sentence.translation.lang}, {unreviewed ? "UNREVIEWED draft" : sentence.translation.evidence}): </Text>{sentence.translation.text}</Text>
        ) : (
          <Text style={[s.muted, { marginTop: 10 }]}>{source === "pack" ? "This reading pack has no translation for this sentence." : "No translation is available for your own texts."}</Text>
        )}
      </View>
    </Modal>
  );
}
export { STATE_LABEL };
