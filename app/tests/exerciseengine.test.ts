import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { choiceOrder, EX_TYPES, grade, matchOrder, normalize, orderTokens, parseExercise, Round, score, withinEdits, type Exercise, type ExerciseRow, type Lang } from "../src/lib/exerciseEngine.ts";

const row = (type: string, data: object, o: Partial<ExerciseRow> = {}): ExerciseRow => ({
  id: "x1", ex_key: "k1", type, stage: "guided", prompt: o.prompt ?? "Prompt", prompt_vi: null, data_json: JSON.stringify(data), explanation_vi: "Giải thích.", self_assess: 0, ...o,
});
const make = (type: string, data: object, lang: Lang = "en", o: Partial<ExerciseRow> = {}): Exercise => {
  const e = parseExercise(row(type, data, o), lang);
  assert.ok(e, `${type} should parse`);
  return e!;
};

test("English normalisation: case, punctuation, spacing, curly quotes and the documented contractions only", () => {
  assert.equal(normalize("  She   Doesn’t like TEA! ", "en"), "she does not like tea");
  assert.equal(normalize("She does not like tea.", "en"), normalize("She doesn't like tea", "en"));
  assert.equal(normalize("I'll go", "en"), normalize("I will go", "en"));
  assert.equal(normalize("They're here", "en"), normalize("They are here", "en"));
  assert.equal(normalize("I can't", "en"), normalize("I cannot", "en"));
  assert.equal(normalize("I won't", "en"), normalize("I will not", "en"));
  // AMBIGUOUS, so not expanded (Phase 11): 's = is/has/possessive, 'd = would/had. Authors list such answers exactly.
  assert.notEqual(normalize("It's late", "en"), normalize("It is late", "en"));
  assert.notEqual(normalize("I'd go", "en"), normalize("I would go", "en"));
  assert.equal(normalize("It's late", "en"), normalize("It’s late.", "en"), "curly apostrophes and punctuation still match");
  assert.notEqual(normalize("John's book", "en"), normalize("John is book", "en"));
  assert.notEqual(normalize("She's gone", "en"), normalize("She has gone", "en"));
  assert.notEqual(normalize("I'd gone", "en"), normalize("I had gone", "en"));
  assert.equal(normalize("seven o'clock", "en"), "seven o'clock");
});

test("Chinese normalisation ignores spaces and punctuation but never converts Simplified to Traditional", () => {
  assert.equal(normalize("我 有 一本書。", "zh"), "我有一本書");
  assert.equal(normalize("你好嗎？", "zh"), normalize("你好嗎", "zh"));
  assert.equal(normalize("ＡＢＣ１２３", "zh"), "ABC123");
  assert.notEqual(normalize("我有一个书", "zh"), normalize("我有一個書", "zh"));
});

test("multiple choice: one right answer, tagged distractors give the author's category, a blank is a blank", () => {
  const e = make("mcq", { choices: [{ text: "an", correct: true }, { text: "a", correct: false, tag: "a-an-choice" }, { text: "the", correct: false }] });
  assert.deepEqual([grade(e, { type: "mcq", choice: 0 }).correct, grade(e, { type: "mcq", choice: 1 }).category, grade(e, { type: "mcq", choice: 2 }).category], [true, "a-an-choice", "incorrect"]);
  assert.equal(grade(e, null).category, "blank");
  assert.equal(grade(e, { type: "mcq", choice: 9 }).category, "blank");
  assert.deepEqual(grade(e, { type: "mcq", choice: 1 }).expected, ["an"]);
  assert.equal(parseExercise(row("mcq", { choices: [{ text: "a", correct: true }, { text: "b", correct: true }] }), "en"), null, "two right answers is malformed");
});

test("fill in the blank accepts every listed alternative, ignores case/punctuation, flags near misses without calling them right", () => {
  const e = make("fill", { answers: ["isn't", "is not"] }, "en", { prompt: "She ____ here." });
  for (const t of ["isn't", "is not", "Is not.", "ISN’T", "  is   not "]) assert.equal(grade(e, { type: "fill", text: t }).correct, true, t);
  const bad = grade(e, { type: "fill", text: "is nott" });
  assert.deepEqual([bad.correct, bad.category], [false, "near-miss"]);
  assert.equal(grade(e, { type: "fill", text: "are" }).category, "incorrect");
  assert.equal(grade(e, { type: "fill", text: "  " }).category, "blank");
  assert.equal(parseExercise(row("fill", { answers: ["x"] }, { prompt: "no blank" }), "en"), null);
  assert.equal(parseExercise(row("fill", { answers: ["x"] }, { prompt: "____ and ____" }), "en"), null);
});

test("a typed answer equal to an authored common mistake takes the author's tag", () => {
  const e = make("error-fix", { sentence: "I have a apple.", answers: ["I have an apple."] });
  const o = grade(e, { type: "error-fix", text: "I have a apple" }, [{ wrong: "I have a apple.", tag: "a-an-choice" }]);
  assert.deepEqual([o.correct, o.category], [false, "a-an-choice"]);
});

test("sentence ordering accepts any listed order and is never solved by the initial shuffle", () => {
  const e = make("order", { tokens: ["Yesterday", "I", "ate", "rice"], answers: [["Yesterday", "I", "ate", "rice"], ["I", "ate", "rice", "Yesterday"]] });
  assert.equal(grade(e, { type: "order", tokens: ["I", "ate", "rice", "Yesterday"] }).correct, true);
  assert.equal(grade(e, { type: "order", tokens: ["Yesterday", "I", "ate", "rice"] }).correct, true);
  assert.equal(grade(e, { type: "order", tokens: ["rice", "ate", "I", "Yesterday"] }).correct, false);
  assert.equal(grade(e, { type: "order", tokens: ["I", "ate"] }).correct, false);
  assert.equal(grade(e, { type: "order", tokens: [] }).category, "blank");
  for (let seed = 0; seed < 50; seed++) {
    const o = orderTokens(e as Extract<Exercise, { type: "order" }>, seed);
    assert.deepEqual([...o].sort(), [0, 1, 2, 3]);
    assert.equal(grade(e, { type: "order", tokens: o.map((i) => (e as any).tokens[i]) }).correct, false, "initial shuffle must not already be an answer");
  }
  assert.equal(parseExercise(row("order", { tokens: ["a", "b", "c"], answers: [["a", "b", "d"]] }), "en"), null);
});

test("Chinese ordering joins without spaces", () => {
  const e = make("order", { tokens: ["我", "有", "一本", "書"], answers: [["我", "有", "一本", "書"]] }, "zh");
  assert.equal(grade(e, { type: "order", tokens: ["我", "有", "一本", "書"] }).correct, true);
  assert.equal(grade(e, { type: "order", tokens: ["書", "有", "我", "一本"] }).correct, false);
});

test("error identification: any listed wrong token is accepted, another token is wrong", () => {
  const e = make("error-id", { tokens: ["She", "go", "to", "school"], wrong: [1] });
  assert.equal(grade(e, { type: "error-id", index: 1 }).correct, true);
  const o = grade(e, { type: "error-id", index: 3 });
  assert.deepEqual([o.correct, o.category, o.expected], [false, "wrong-word-chosen", ["go"]]);
  assert.equal(grade(e, null).category, "blank");
  assert.equal(parseExercise(row("error-id", { tokens: ["a", "b", "c"], wrong: [5] }), "en"), null);
});

test("matching needs every pair right; the right column is shuffled deterministically and never in authored order", () => {
  const e = make("match", { pairs: [{ left: "a", right: "1" }, { left: "b", right: "2" }, { left: "c", right: "3" }] });
  assert.equal(grade(e, { type: "match", pairs: [[0, 0], [1, 1], [2, 2]] }).correct, true);
  assert.equal(grade(e, { type: "match", pairs: [[0, 1], [1, 0], [2, 2]] }).correct, false);
  assert.equal(grade(e, { type: "match", pairs: [[0, 0], [1, 1]] }).correct, false, "incomplete");
  assert.equal(grade(e, { type: "match", pairs: [[0, 0], [0, 0], [2, 2]] }).correct, false, "duplicate left");
  assert.equal(grade(e, null).category, "blank");
  const m = matchOrder(e as Extract<Exercise, { type: "match" }>, 3);
  assert.deepEqual([...m].sort(), [0, 1, 2]);
  assert.notDeepEqual(m, [0, 1, 2]);
  assert.deepEqual(matchOrder(e as Extract<Exercise, { type: "match" }>, 3), m, "same seed, same order");
});

test("transform: closed answers are machine-graded, open ones are self-assessed and never auto-correct", () => {
  const closed = make("transform", { source: "She likes tea.", answers: ["She does not like tea.", "She doesn't like tea."] });
  assert.equal(grade(closed, { type: "transform", text: "She doesn’t like tea" }).correct, true);
  assert.equal(grade(closed, { type: "transform", text: "She not like tea" }).correct, false);
  const open = make("construct", { modelAnswers: ["I have a bike."], checklistVi: "Kiểm tra a/an." }, "en", { self_assess: 1 });
  const typedText = grade(open, { type: "construct", text: "I have a bike." });
  assert.deepEqual([typedText.correct, typedText.graded], [false, "self"], "typing into a self-assessed exercise does not grade it");
  const yes = grade(open, { type: "self", rating: "yes" });
  assert.deepEqual([yes.correct, yes.graded, yes.expected, yes.checklistVi], [true, "self", ["I have a bike."], "Kiểm tra a/an."]);
  assert.equal(grade(open, { type: "self", rating: "partly" }).category, "self-partly");
  assert.equal(grade(open, { type: "self", rating: "no" }).correct, false);
  assert.equal(parseExercise(row("construct", { modelAnswers: ["x"] }, { self_assess: 1 }), "en"), null, "self-assessed needs a checklist");
  const guided = make("construct", { words: ["I", "have"], answers: ["I have a pen."] });
  assert.equal(grade(guided, { type: "construct", text: "i have a pen" }).correct, true);
});

test("a malformed or unknown exercise is skipped, not shown", () => {
  assert.equal(parseExercise(row("mcq", {}), "en"), null);
  assert.equal(parseExercise(row("telepathy", {}), "en"), null);
  assert.equal(parseExercise({ ...row("fill", { answers: ["x"] }, { prompt: "a ____" }), data_json: "{" }, "en"), null);
  assert.equal(parseExercise({ ...row("fill", { answers: ["x"] }, { prompt: "a ____" }), stage: "expert" }, "en"), null);
  assert.equal(parseExercise({ ...row("fill", { answers: ["x"] }, { prompt: "a ____" }), explanation_vi: "" }, "en"), null);
});

test("option order is deterministic and a permutation", () => {
  const e = make("mcq", { choices: [{ text: "a", correct: true }, { text: "b", correct: false }, { text: "c", correct: false }, { text: "d", correct: false }] }) as Extract<Exercise, { type: "mcq" }>;
  assert.deepEqual(choiceOrder(e, 1), choiceOrder(e, 1));
  assert.deepEqual([...choiceOrder(e, 7)].sort(), [0, 1, 2, 3]);
});

test("a round collects outcomes, scores them and retries only what was missed", () => {
  const a = make("fill", { answers: ["an"] }, "en", { id: "a", ex_key: "a", prompt: "____ apple" });
  const b = make("fill", { answers: ["a"] }, "en", { id: "b", ex_key: "b", prompt: "____ pen" });
  const r = new Round([a, b]);
  assert.equal(r.current?.key, "a");
  assert.throws(() => r.next(), "cannot move on without answering");
  assert.equal(r.submit({ type: "fill", text: "an" }).correct, true);
  r.next();
  assert.equal(r.submit({ type: "fill", text: "an" }).correct, false);
  r.next();
  assert.equal(r.done, true);
  assert.deepEqual(r.score, { correct: 1, total: 2, pct: 50 });
  assert.throws(() => r.submit({ type: "fill", text: "a" }), "finished");
  const again = r.retry();
  assert.deepEqual(again.items.map((x) => x.key), ["b"]);
});

test("score is plain counts", () => {
  assert.deepEqual(score([{ correct: true }, { correct: false }, { correct: true }]), { correct: 2, total: 3, pct: 67 });
  assert.deepEqual(score([]), { correct: 0, total: 0, pct: 0 });
  assert.equal(withinEdits("kitten", "sitten", 1), true);
  assert.equal(withinEdits("kitten", "sitting", 1), false);
});

// ---- cross-check: every committed draft exercise parses, accepts all of its own answers and rejects a deliberately wrong one
const GRAMMAR = new URL("../../curriculum/grammar/", import.meta.url).pathname;
const drafts: any[] = [];
for (const lang of ["en", "zh"]) {
  const dir = GRAMMAR + lang;
  if (existsSync(dir)) for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) drafts.push(JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));
}
test("committed grammar drafts: the engine accepts every listed answer and rejects non-answers", () => {
  assert.ok(drafts.length >= 1);
  const typesSeen = new Set<string>();
  for (const d of drafts) {
    const lang: Lang = d.language;
    const mistakes = d.mistakes.map((m: any) => ({ wrong: m.wrong, tag: m.tag }));
    for (const x of d.exercises) {
      const { key, type, stage, prompt, promptVi, explanationVi, selfAssess, ...body } = x;
      const e = parseExercise({ id: `${d.conceptKey}/${key}`, ex_key: key, type, stage, prompt, prompt_vi: promptVi ?? null, data_json: JSON.stringify(body), explanation_vi: explanationVi, self_assess: selfAssess ? 1 : 0 }, lang);
      const where = `${d.slug}/${key}`;
      assert.ok(e, `${where} must parse`);
      typesSeen.add(type);
      assert.ok(EX_TYPES.includes(type));
      switch (e!.type) {
        case "mcq": e.choices.forEach((c, i) => assert.equal(grade(e!, { type: "mcq", choice: i }).correct, c.correct, where)); break;
        case "fill": case "error-fix": for (const a of e.answers) assert.equal(grade(e!, { type: e!.type as "fill", text: a }).correct, true, `${where}: ${a}`); break;
        case "transform": case "construct":
          if (e.selfAssess) assert.equal(grade(e, { type: "self", rating: "yes" }).correct, true, where);
          else for (const a of e.answers) assert.equal(grade(e, { type: e.type, text: a }).correct, true, `${where}: ${a}`);
          break;
        case "order": for (const a of e.answers) assert.equal(grade(e, { type: "order", tokens: a }).correct, true, where);
          assert.equal(grade(e, { type: "order", tokens: orderTokens(e, 1).map((i) => e.tokens[i]) }).correct, false, `${where}: scrambled start must not be an answer`); break;
        case "error-id": for (const i of e.wrong) assert.equal(grade(e, { type: "error-id", index: i }).correct, true, where);
          assert.equal(grade(e, { type: "error-id", index: e.tokens.findIndex((_, i) => !e.wrong.includes(i)) }).correct, false, where); break;
        case "match": assert.equal(grade(e, { type: "match", pairs: e.pairs.map((_, i) => [i, i] as [number, number]) }).correct, true, where); break;
      }
      // a clearly wrong typed answer is never accepted
      if (e!.type === "fill" || e!.type === "error-fix" || (e!.type === "transform" && !e!.selfAssess)) assert.equal(grade(e!, { type: e!.type as "fill", text: "zzz qqq" }).correct, false, where);
      // the authored incorrect sentence of an error-fix is never an accepted answer
      if (e!.type === "error-fix") assert.equal(grade(e, { type: "error-fix", text: e.sentence }, mistakes).correct, false, `${where}: incorrect sentence accepted`);
    }
  }
  assert.ok(typesSeen.size >= 3);
});
