import { test } from "node:test";
import assert from "node:assert/strict";
import { compare, DictationRound, tokensEn, tokensZh } from "../src/lib/dictation.ts";

test("English: case, punctuation, curly quotes and spacing are ignored; spelling is not", () => {
  const r = compare("en", "I wake up at seven o'clock.", "  i WAKE up at seven o’clock ");
  assert.equal(r.correct, true);
  assert.equal(r.accuracy, 100);
  const s = compare("en", "She has a sore throat.", "She has a sore troat.");
  assert.deepEqual([s.correct, s.wrong], [false, [{ expected: "throat", answer: "troat" }]]);
  assert.equal(s.accuracy, 80);
});

test("English: missing, wrong and extra words are identified separately", () => {
  const r = compare("en", "Then I eat breakfast with my family.", "Then I eat the breakfast my family dinner");
  assert.deepEqual(r.missing, ["with"]);
  assert.deepEqual(r.extra, ["the", "dinner"]);
  assert.deepEqual(r.wrong, []);
  const w = compare("en", "We buy apples, bread and milk.", "We buy apples bread and juice");
  assert.deepEqual(w.wrong, [{ expected: "milk", answer: "juice" }]);
  assert.deepEqual(w.focusWords, ["milk"]);
  assert.deepEqual(compare("en", "a b c", "").missing, ["a", "b", "c"]);
  assert.equal(compare("en", "a b c", "").accuracy, 0);
  assert.equal(compare("en", "", "").correct, false, "nothing to compare is not a correct answer");
});

test("English contractions: accepted either way with a note; strict mode compares as typed; 's is never expanded", () => {
  const r = compare("en", "I don't like it.", "I do not like it");
  assert.equal(r.correct, true);
  assert.match(r.notes[0], /accepted as the same/);
  assert.equal(compare("en", "I do not like it.", "I don't like it").correct, true);
  assert.equal(compare("en", "I cannot go.", "I can not go").correct, true);
  assert.equal(compare("en", "I don't like it.", "I do not like it", { contractions: "strict" }).correct, false);
  assert.equal(compare("en", "It's late.", "It is late").correct, false, "'s is ambiguous (is/has) so no expansion");
  assert.deepEqual(tokensEn("well-known, 3 o'clock").map((t) => t.t), ["well-known", "3", "o'clock"]);
});

test("Chinese: punctuation (full or half width) and spaces are ignored; comparison is per character", () => {
  assert.equal(compare("zh", "我喜歡我的學校。", "我喜歡 我的學校").correct, true);
  assert.equal(compare("zh", "老師說：「大家好！」", "老師說,大家好!").correct, true);
  const r = compare("zh", "我喜歡我的學校。", "我喜歡我的學院");
  assert.deepEqual(r.wrong, [{ expected: "校", answer: "院" }]);
  assert.equal(r.accuracy, 86);
  const m = compare("zh", "今天下雨", "今天雨");
  assert.deepEqual(m.missing, ["下"]);
  const e = compare("zh", "今天下雨", "今天下大雨");
  assert.deepEqual(e.extra, ["大"]);
  assert.deepEqual(tokensZh("你好，World 123！").map((t) => t.t), ["你", "好", "W", "o", "r", "l", "d", "1", "2", "3"]);
});

test("Chinese: a simplified answer is wrong unless the learner opted in; the note names the Traditional form", () => {
  const variantOf = (e: string, a: string) => e === "學" && a === "学";
  const strict = compare("zh", "我愛學校", "我愛学校", { variantOf });
  assert.equal(strict.correct, false);
  assert.match(strict.notes[0], /simplified form of 學/);
  const lenient = compare("zh", "我愛學校", "我愛学校", { variantOf, acceptVariants: true });
  assert.equal(lenient.correct, true);
  // without a variant table nothing is guessed
  assert.equal(compare("zh", "我愛學校", "我愛学校").correct, false);
});

test("Chinese word-level feedback groups wrong or missing characters into the expected words", () => {
  const r = compare("zh", "我喜歡我的學校", "我喜歡我的學院", { words: ["我", "喜歡", "我", "的", "學校"] });
  assert.deepEqual(r.focusWords, ["學校"]);
  const m = compare("zh", "我喜歡我的學校", "我我的學校", { words: ["我", "喜歡", "我", "的", "學校"] });
  assert.deepEqual(m.focusWords, ["喜歡"]);
});

test("alignment is deterministic and maximises matching words", () => {
  const r = compare("en", "one two three four", "one three five four six");
  assert.deepEqual(r.ops.map((o) => o.kind), ["match", "missing", "match", "extra", "match", "extra"]);
  assert.deepEqual([r.missing, r.extra, r.wrong], [["two"], ["five", "six"], []]);
  assert.deepEqual(compare("en", "one two three four", "one three five four six"), r);
});

test("DictationRound: attempts, summary and retrying only the incorrect sentences", () => {
  const round = new DictationRound([{ ord: 0, text: "I am happy." }, { ord: 1, text: "You are kind." }]);
  assert.equal(round.submit("en", "I am happy").result.correct, true);
  round.advance();
  const bad = round.submit("en", "You kind");
  assert.equal(bad.attemptNo, 1);
  assert.equal(round.finished, true);
  assert.deepEqual(round.summary(), { sentences: 2, correct: 1, averageAccuracy: Math.round((100 + bad.result.accuracy) / 2) });
  const again = round.retryIncorrect()!;
  assert.equal(again.size, 1);
  assert.equal(again.current!.ord, 1);
  assert.equal(again.submit("en", "you are kind").attemptNo, 2);
  assert.equal(again.retryIncorrect(), null);
});
