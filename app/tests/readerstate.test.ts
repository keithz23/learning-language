import test from "node:test";
import assert from "node:assert/strict";
import { adapt, fixture, userDb, save } from "./fixtures.ts";
import { readTokens, splitSentences, wordKey, knownHeadwords, candidateKeys } from "../src/lib/reader.ts";
import * as V from "../src/lib/vocabState.ts";
import * as P from "../src/lib/readerPrefs.ts";
import { setKnown } from "../src/lib/saved.ts";
import { ensureCards, getQueue, rateCard } from "../src/lib/cards.ts";

const NOW = new Date("2026-12-19T10:00:00Z");

test("splitSentences: terminators, quotes, CJK, no terminator, empty; always lossless", () => {
  assert.deepEqual(splitSentences("Hello there. How are you? Fine!"), ["Hello there. ", "How are you? ", "Fine!"]);
  assert.deepEqual(splitSentences('He said "go." Then left'), ['He said "go." ', "Then left"]);
  assert.deepEqual(splitSentences("你好。我是學生！你呢？"), ["你好。", "我是學生！", "你呢？"]);
  assert.deepEqual(splitSentences("no terminator"), ["no terminator"]);
  assert.deepEqual(splitSentences(""), []);
  for (const t of ["A. B? C…", "。。。", "x", "Wait... what?!", "他說：「好。」然後走了"]) assert.equal(splitSentences(t).join(""), t);
});

test("zh segmentation: longest match wins, leftovers are unrecognized, text is preserved", async () => {
  const { content } = await dict();
  const text = "杯子裡有白色的百科全書，你好嗎？";
  const known = await knownHeadwords(content, candidateKeys(text));
  const tok = readTokens(text, "zh", known);
  assert.equal(tok.map((t) => t.text).join(""), text);
  const words = tok.filter((t) => t.kind === "word").map((t) => t.text);
  assert.deepEqual(words, ["杯子", "白", "百科全書", "你"], "杯子 is one word, not 杯 + 子; 百科全書 is one word");
  assert.deepEqual(tok.filter((t) => t.kind === "unrecognized").map((t) => t.text), ["裡", "有", "色", "的", "好", "嗎"]);
  assert.ok(tok.filter((t) => t.kind === "plain").every((t) => !/[㐀-鿿]/.test(t.text)));
});

test("zh segmentation is greedy by length and does not guess: a known longer word hides its parts", () => {
  const tok = (t: string, k: string[]) => readTokens(t, "zh", new Set(k)).filter((x) => x.kind === "word").map((x) => x.text);
  assert.deepEqual(tok("說明天氣", ["說", "說明", "明天", "天氣", "明", "天"]), ["說明", "天氣"], "說明天 resolves greedily to 說明 + 天...: documented limitation, no frequency data");
  assert.deepEqual(tok("說明天", ["說明", "明天", "說", "天"]), ["說明", "天"]);
  assert.deepEqual(tok("明天", ["說明", "明天"]), ["明天"]);
  assert.deepEqual(tok("ABC", []), []);
});

test("en tokens: keys are case-folded; punctuation plain; every word starts as a word", () => {
  const tok = readTokens("The Cat's hat.", "en", new Set());
  assert.deepEqual(tok.filter((t) => t.kind === "word").map((t) => t.key), ["the", "cat's", "hat"]);
  assert.equal(wordKey("ÉCOLE", "en"), "école");
  assert.equal(wordKey("你", "zh"), "你");
});

async function dict() {
  const content = adapt(fixture());
  return { content };
}

test("vocabulary state follows saved words, reviews and 'known'; unrecognised and unknown are told apart", async () => {
  const { content } = await dict();
  const { u, db } = (await userDb()) as any;
  const keys = ["apple", "banana", "cat", "dog", "zzzz"];
  let st = await V.wordStates(content, db, "en", keys);
  assert.deepEqual(keys.map((k) => st.get(k)), ["unknown", "unknown", "unknown", "unknown", "unrecognized"]);
  save(u, "en", "e1");                       // apple saved
  save(u, "en", "e2");                       // banana saved ...
  save(u, "en", "e3");                       // cat saved, then reviewed
  save(u, "en", "e5");                       // dog saved, then marked known
  const deck = "d1";
  db.runAsync("INSERT INTO deck(id,language_code,name,created_at_utc) VALUES (?,?,?,?)", [deck, "en", "Saved2", NOW.toISOString()]);
  for (const id of ["sw-e3"]) await db.runAsync("INSERT INTO deck_word(deck_id,saved_word_id,added_at_utc) VALUES (?,?,?)", [deck, id, NOW.toISOString()]);
  await ensureCards(db, "en", null, NOW);
  const q = await getQueue(db, { lang: "en", deckId: null, now: NOW, dayStart: new Date("2026-12-19T00:00:00Z"), newLimit: 5 });
  await rateCard(db, { cardId: q[0].id, rating: 3, now: NOW, eventId: "ev1" });
  await setKnown(db, "sw-e5", true);
  st = await V.wordStates(content, db, "en", keys);
  assert.deepEqual(keys.map((k) => st.get(k)), ["saved", "saved", "learning", "known", "unrecognized"]);
});

test("an undone review does not make a word 'learning'", async () => {
  const { content } = await dict();
  const { u, db } = (await userDb()) as any;
  save(u, "en", "e1");
  await db.runAsync("INSERT INTO deck(id,language_code,name,created_at_utc) VALUES ('d','en','X',?)", [NOW.toISOString()]);
  await db.runAsync("INSERT INTO deck_word VALUES ('d','sw-e1',?)", [NOW.toISOString()]);
  await ensureCards(db, "en", null, NOW);
  const [c] = await getQueue(db, { lang: "en", deckId: null, now: NOW, dayStart: new Date("2026-12-19T00:00:00Z"), newLimit: 5 });
  await rateCard(db, { cardId: c.id, rating: 3, now: NOW, eventId: "ev2" });
  assert.equal((await V.wordStates(content, db, "en", ["apple"])).get("apple"), "learning");
  const { undoReview } = await import("../src/lib/cards.ts");
  await undoReview(db, { eventId: "ev2", now: NOW });
  assert.equal((await V.wordStates(content, db, "en", ["apple"])).get("apple"), "saved");
});

test("vocabulary states are independent per language", async () => {
  const { content } = await dict();
  const { u, db } = (await userDb()) as any;
  save(u, "zh", "z1");                      // 杯 saved in Chinese
  save(u, "en", "e1");
  const zh = await V.wordStates(content, db, "zh", ["杯", "杯子"]);
  assert.deepEqual([zh.get("杯"), zh.get("杯子")], ["saved", "unknown"]);
  assert.equal((await V.wordStates(content, db, "en", ["apple"])).get("apple"), "saved");
  assert.equal((await V.wordStates(content, db, "en", ["杯"])).get("杯"), "unrecognized", "a Chinese word is never an English word");
  assert.equal((await V.wordStates(content, db, "zh", ["apple"])).get("apple"), "unrecognized");
});

test("homographs: the furthest-along state wins (白 has two entries)", async () => {
  const { content } = await dict();
  const { u, db } = (await userDb()) as any;
  assert.equal((await V.wordStates(content, db, "zh", ["白"])).get("白"), "unknown");
  save(u, "zh", "z4");
  assert.equal((await V.wordStates(content, db, "zh", ["白"])).get("白"), "saved");
  assert.equal(V.mergeStates([]), "unrecognized");
  assert.equal(V.mergeStates(["unknown", "known", "saved"]), "known");
});

test("marking known suspends the card instead of deleting it; ensureCards never recreates one; undo restores", async () => {
  const { u, db } = (await userDb()) as any;
  save(u, "en", "e1");
  await db.runAsync("INSERT INTO deck(id,language_code,name,created_at_utc) VALUES ('d','en','X',?)", [NOW.toISOString()]);
  await db.runAsync("INSERT INTO deck_word VALUES ('d','sw-e1',?)", [NOW.toISOString()]);
  await ensureCards(db, "en", null, NOW);
  const dayStart = new Date("2026-12-19T00:00:00Z");
  assert.equal((await getQueue(db, { lang: "en", deckId: null, now: NOW, dayStart, newLimit: 5 })).length, 1);
  await setKnown(db, "sw-e1", true);
  assert.equal((await getQueue(db, { lang: "en", deckId: null, now: NOW, dayStart, newLimit: 5 })).length, 0);
  assert.equal((await db.getFirstAsync("SELECT COUNT(*) AS n FROM card")).n, 1, "card kept");
  await setKnown(db, "sw-e1", false);
  assert.equal((await getQueue(db, { lang: "en", deckId: null, now: NOW, dayStart, newLimit: 5 })).length, 1);
  // a known word with no card yet gets none
  save(u, "en", "e2");
  await db.runAsync("INSERT INTO deck_word VALUES ('d','sw-e2',?)", [NOW.toISOString()]);
  await setKnown(db, "sw-e2", true);
  await ensureCards(db, "en", null, NOW);
  assert.equal((await db.getFirstAsync("SELECT COUNT(*) AS n FROM card WHERE saved_word_id='sw-e2'")).n, 0);
});

test("summarize counts tokens by state", () => {
  const toks = readTokens("apple, apple zzz 杯", "en", new Set());
  const st = new Map<string, V.VocabState>([["apple", "saved"], ["zzz", "unrecognized"]]);
  assert.deepEqual(V.summarize(toks.filter((t) => t.kind !== "plain"), st), { unknown: 0, saved: 2, learning: 0, known: 0, unrecognized: 1 });
});

test("reader prefs: tolerant parse, defaults, save/load round-trip, metrics", async () => {
  assert.deepEqual(P.parsePrefs({}), P.DEFAULT_PREFS);
  assert.deepEqual(P.parsePrefs({ reader_font: "9", reader_spacing: "wide", reader_highlight: "0" }), { highlight: false, font: 1, spacing: "normal" });
  const { db } = (await userDb()) as any;
  await P.savePrefs(db, { highlight: false, font: 1.3, spacing: "relaxed" });
  await P.savePrefs(db, { font: 1.15 });
  assert.deepEqual(await P.loadPrefs(db), { highlight: false, font: 1.15, spacing: "relaxed" });
  const m = P.readerMetrics(P.DEFAULT_PREFS, "en"), z = P.readerMetrics(P.DEFAULT_PREFS, "zh");
  assert.ok(z.fontSize > m.fontSize && z.lineHeight / z.fontSize > m.lineHeight / m.fontSize);
  assert.ok(P.readerMetrics({ ...P.DEFAULT_PREFS, font: 1.5 }, "en").fontSize > m.fontSize);
});

import { baseFormCandidates } from "../src/lib/morphology.ts";
test("baseFormCandidates: regular suffix rules only; no irregulars, no tiny or non-alphabetic input", () => {
  const c = baseFormCandidates;
  assert.deepEqual(c("lessons"), ["lesson"]);
  assert.ok(c("walks").includes("walk"));
  assert.ok(c("studies").includes("study"));
  assert.ok(c("boxes").includes("box"));
  assert.deepEqual(c("running").slice(0, 2), ["run", "runn"]);
  assert.ok(c("making").includes("make"));
  assert.ok(c("stopped").includes("stop"));
  assert.ok(c("tried").includes("try"));
  assert.ok(c("happier").includes("happy"));
  assert.ok(c("biggest").includes("big"));
  assert.ok(!c("glass").includes("glas"), "-ss is not a plural");
  assert.deepEqual(c("went"), [], "irregular forms are not guessed");
  assert.deepEqual(c("is"), []); assert.deepEqual(c("don't"), []); assert.deepEqual(c("café"), []); assert.deepEqual(c(""), []);
  assert.ok(!c("lessons").includes("lessons"));
});

test("an inflected English word takes the state of its base form; exact matches are never overridden", async () => {
  const content = adapt(fixture());
  const { u, db } = (await userDb()) as any;
  save(u, "en", "e5"); // dog
  const st = await V.wordStates(content, db, "en", ["dogs", "ants", "running", "apple", "glorps"]);
  assert.deepEqual(["dogs", "ants", "running", "apple", "glorps"].map((k) => st.get(k)), ["saved", "unknown", "unknown", "unknown", "unrecognized"]);
});
