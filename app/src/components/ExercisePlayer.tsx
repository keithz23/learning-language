import React, { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { choiceOrder, grade, matchOrder, orderTokens, type Answer, type Exercise, type KnownMistake, type Outcome } from "@/lib/exerciseEngine";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

const TYPE_TEXT: Record<Exercise["type"], string> = {
  mcq: "Multiple choice", fill: "Fill in the blank", order: "Put in order", "error-id": "Find the mistake", "error-fix": "Correct the sentence", match: "Match", transform: "Rewrite", construct: "Build a sentence",
};
export const typeText = (e: Exercise) => TYPE_TEXT[e.type];

function Opt({ label, on, press, disabled, state }: { label: string; on?: boolean; press: () => void; disabled?: boolean; state?: "right" | "wrong" | null }) {
  const { c, s } = useUi();
  const border = state === "right" ? c.primary : state === "wrong" ? c.danger : on ? c.primary : c.line;
  return (
    <Pressable onPress={press} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ selected: !!on, disabled: !!disabled }}
      style={[s.card, { minHeight: 48, justifyContent: "center", marginBottom: 8, borderWidth: on || state ? 2 : 1, borderColor: border, backgroundColor: on ? c.sel : c.surface }]}>
      <Text style={s.p}>{label}{state === "right" ? "  ✓" : state === "wrong" ? "  ✗" : ""}</Text>
    </Pressable>
  );
}
/** Compact cell for two-column matching: both columns stay on screen together on a small phone. */
function Cell({ label, sub, on, done, press, disabled }: { label: string; sub?: string; on?: boolean; done?: boolean; press: () => void; disabled?: boolean }) {
  const { c, s } = useUi();
  return (
    <Pressable onPress={press} disabled={disabled} accessibilityRole="button" accessibilityLabel={sub ? `${label}, matched ${sub.replace("→ ", "")}` : label} accessibilityState={{ selected: !!on, disabled: !!disabled }}
      style={{ minHeight: 56, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 8, borderRadius: 10, justifyContent: "center", borderWidth: on ? 2 : 1, borderColor: on ? c.primary : c.line, backgroundColor: on ? c.sel : c.surface, opacity: done && !on ? 0.6 : 1 }}>
      <Text style={[s.p, { fontSize: 16 }]}>{label}</Text>
      {sub ? <Text style={[s.muted, { fontSize: 13 }]}>{sub}</Text> : null}
    </Pressable>
  );
}
function Token({ text, press, dim, label }: { text: string; press: () => void; dim?: boolean; label?: string }) {
  const { c, s } = useUi();
  return (
    <Pressable onPress={press} disabled={dim} accessibilityRole="button" accessibilityLabel={label ?? text}
      style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 12, marginRight: 8, marginBottom: 8, borderRadius: 10, borderWidth: 1, borderColor: c.line, backgroundColor: c.chip, justifyContent: "center", alignItems: "center", opacity: dim ? 0.3 : 1 }}>
      <Text style={[s.p, { fontSize: 18 }]}>{text}</Text>
    </Pressable>
  );
}

/**
 * Plays one exercise of any type. Controlled by the parent: `onAnswered` fires once with the deterministic outcome (and the answer), `onNext` when the learner continues.
 * Self-assessed exercises show the model answers and a checklist first, then ask the learner to judge their own answer; nothing here pretends to grade open writing.
 */
export function ExercisePlayer({ ex, mistakes, seed = 0, last, onAnswered, onNext }: {
  ex: Exercise; mistakes: KnownMistake[]; seed?: number; last?: boolean; onAnswered: (o: Outcome, a: Answer | null) => void; onNext: () => void;
}) {
  const { c, s } = useUi();
  const [pick, setPick] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [built, setBuilt] = useState<number[]>([]);
  const [pairs, setPairs] = useState<Array<[number, number]>>([]);
  const [leftSel, setLeftSel] = useState<number | null>(null);
  const [out, setOut] = useState<Outcome | null>(null);
  const [peeked, setPeeked] = useState(false);
  const mOrder = useMemo(() => (ex.type === "mcq" ? choiceOrder(ex, seed) : []), [ex, seed]);
  const tOrder = useMemo(() => (ex.type === "order" ? orderTokens(ex, seed) : []), [ex, seed]);
  const rOrder = useMemo(() => (ex.type === "match" ? matchOrder(ex, seed) : []), [ex, seed]);
  const selfAssessed = (ex.type === "transform" || ex.type === "construct") && ex.selfAssess;

  const submit = (a: Answer | null) => { const o = grade(ex, a, mistakes); setOut(o); onAnswered(o, a); };
  const answer = (): Answer | null => {
    switch (ex.type) {
      case "mcq": return pick === null ? null : { type: "mcq", choice: pick };
      case "fill": case "error-fix": case "transform": case "construct": return { type: ex.type, text };
      case "order": return { type: "order", tokens: built.map((i) => ex.tokens[i]) };
      case "error-id": return pick === null ? null : { type: "error-id", index: pick };
      case "match": return { type: "match", pairs };
    }
  };
  const ready = selfAssessed ? peeked : ex.type === "mcq" || ex.type === "error-id" ? pick !== null : ex.type === "order" ? built.length === ex.tokens.length : ex.type === "match" ? pairs.length === ex.pairs.length : text.trim().length > 0;
  const locked = out !== null;

  const body = (() => {
    switch (ex.type) {
      case "mcq": return mOrder.map((i) => {
        const ch = ex.choices[i];
        return <Opt key={i} label={ch.text} on={pick === i} disabled={locked} press={() => setPick(i)} state={locked ? (ch.correct ? "right" : pick === i ? "wrong" : null) : null} />;
      });
      case "error-id": return (
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {ex.tokens.map((t, i) => <Token key={i} text={t} dim={locked && pick !== i && !ex.wrong.includes(i)} press={() => !locked && setPick(i)} label={`${t}${pick === i ? ", selected" : ""}`} />)}
        </View>);
      case "order": return (
        <>
          <Text style={s.muted}>Your sentence</Text>
          <View style={[s.card, { minHeight: 64, flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start" }]} accessibilityLabel={`Your sentence: ${built.map((i) => ex.tokens[i]).join(" ")}`}>
            {built.map((i, k) => <Token key={k} text={ex.tokens[i]} press={() => !locked && setBuilt(built.filter((_, j) => j !== k))} label={`${ex.tokens[i]}, tap to remove`} />)}
          </View>
          <Text style={s.muted}>Tap the words in order</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
            {tOrder.map((i) => <Token key={i} text={ex.tokens[i]} dim={built.includes(i) || locked} press={() => setBuilt([...built, i])} />)}
          </View>
        </>);
      case "match": return (
        <>
          <Text style={s.muted}>Tap an item on the left, then its match on the right. Matched pairs show on the left.</Text>
          <View style={{ flexDirection: "row", marginTop: 8 }}>
            <View style={{ flex: 1, marginRight: 6 }}>
              {ex.pairs.map((p, li) => {
                const got = pairs.find((x) => x[0] === li);
                return <Cell key={li} label={p.left} sub={got ? "→ " + ex.pairs[got[1]].right : undefined} on={leftSel === li} done={!!got} disabled={locked}
                  press={() => { setPairs(pairs.filter((x) => x[0] !== li)); setLeftSel(li); }} />;
              })}
            </View>
            <View style={{ flex: 1, marginLeft: 6 }}>
              {rOrder.map((ri) => (
                <Cell key={ri} label={ex.pairs[ri].right} done={pairs.some((x) => x[1] === ri)} disabled={locked || leftSel === null || pairs.some((x) => x[1] === ri)}
                  press={() => { if (leftSel !== null) { setPairs([...pairs.filter((x) => x[0] !== leftSel), [leftSel, ri]]); setLeftSel(null); } }} />
              ))}
            </View>
          </View>
        </>);
      case "transform": case "construct": return (
        <>
          {ex.type === "transform" ? <View style={s.card}><Text style={s.muted}>Original</Text><Text style={[s.p, { fontSize: 18 }]}>{ex.source}</Text></View>
            : <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{ex.words.map((w, i) => <View key={i} style={s.chip}><Text style={[s.chipText, { fontSize: 15 }]}>{w}</Text></View>)}</View>}
          <TextInput style={[s.input, { marginTop: 8, minHeight: 72, textAlignVertical: "top" }]} multiline value={text} onChangeText={setText} editable={!locked} autoCapitalize="none" autoCorrect={false}
            accessibilityLabel="Your answer" placeholder="Type your answer" placeholderTextColor={c.muted} />
        </>);
      case "error-fix": return (
        <>
          <View style={s.card}><Text style={[s.p, { fontSize: 18 }]}>{ex.sentence}</Text></View>
          <TextInput style={s.input} value={text} onChangeText={setText} editable={!locked} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Corrected sentence" placeholder="Type the corrected sentence" placeholderTextColor={c.muted} />
        </>);
      case "fill": return (
        <TextInput style={s.input} value={text} onChangeText={setText} editable={!locked} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Your answer" placeholder="Type the missing word(s)" placeholderTextColor={c.muted} />);
    }
  })();

  return (
    <View>
      <Text style={s.section}>{TYPE_TEXT[ex.type]}</Text>
      <Text style={[s.h2, { lineHeight: 28, marginBottom: 4 }]} accessibilityRole="header">{ex.prompt}</Text>
      {ex.promptVi ? <Text style={[s.muted, { marginBottom: 10 }]}>{ex.promptVi}</Text> : null}
      {selfAssessed && !locked ? (
        <>
          {body}
          {!peeked ? <Button label="Show model answer" kind="plain" disabled={text.trim().length === 0} onPress={() => setPeeked(true)} /> : (
            <View style={[s.card, { marginTop: 10 }]}>
              <Text style={s.section}>Model answer{(ex.type === "transform" || ex.type === "construct") && ex.modelAnswers.length > 1 ? "s" : ""}</Text>
              {(ex.type === "transform" || ex.type === "construct" ? ex.modelAnswers : []).map((m, i) => <Text key={i} style={s.p}>{m}</Text>)}
              {(ex.type === "transform" || ex.type === "construct") && ex.checklistVi ? <Text style={[s.muted, { marginTop: 6 }]}>{ex.checklistVi}</Text> : null}
              <Text style={[s.p, { marginTop: 10 }]}>How did your answer compare?</Text>
              {(["yes", "partly", "no"] as const).map((r) => <Opt key={r} label={r === "yes" ? "It matches" : r === "partly" ? "Partly right" : "Not right"} press={() => submit({ type: "self", rating: r })} />)}
              <Text style={s.muted}>Self-assessed answers help you practise but never count as proof of mastery.</Text>
            </View>
          )}
        </>
      ) : body}
      {!locked && !selfAssessed ? <Button label="Check" disabled={!ready} onPress={() => submit(answer())} /> : null}
      {locked && out ? (
        <View accessibilityLiveRegion="polite" style={[s.card, { marginTop: 12, borderColor: out.correct ? c.primary : c.danger, borderWidth: 2 }]}>
          <Text style={[s.h2, { color: out.correct ? c.primary : c.danger }]}>{out.graded === "self" ? "Recorded" : out.correct ? "Correct" : out.category === "blank" ? "No answer" : out.category === "near-miss" ? "Almost" : "Not quite"}</Text>
          {out.graded === "auto" && !out.correct && out.given ? <Text style={[s.muted, { marginTop: 4 }]}>Your answer: {out.given}</Text> : null}
          {out.graded === "auto" && out.expected.length && !out.correct ? <Text style={[s.p, { marginTop: 4 }]}>Answer: {out.expected.join(" / ")}</Text> : null}
          {out.graded === "auto" && out.correct && (ex.type === "fill" || ex.type === "error-fix" || ex.type === "order" || ex.type === "transform" || ex.type === "construct") && out.expected.filter((x) => x !== out.given).length ? <Text style={[s.muted, { marginTop: 4 }]}>Also accepted: {out.expected.filter((x) => x !== out.given).slice(0, 3).join(" / ")}</Text> : null}
          <Text style={[s.p, { marginTop: 6 }]}>{out.explanationVi}</Text>
          <Button label={last ? "Finish" : "Next"} onPress={onNext} />
        </View>
      ) : null}
    </View>
  );
}
