import test from "node:test";
import assert from "node:assert/strict";
import { adapt, fixture, save, userDb } from "./fixtures.ts";
import { decodeTxt, extractVocabulary, MAX_TXT_BYTES, TextImportError, titleFromFileName } from "../src/lib/textlearn.ts";
import { MAX_BODY } from "../src/lib/reader.ts";

const enc = (s: string) => new TextEncoder().encode(s);

test("decodeTxt: UTF-8, BOM stripped, CRLF normalised, Chinese intact", () => {
  assert.equal(decodeTxt(enc("\uFEFFHello\r\nworld")), "Hello\nworld");
  assert.equal(decodeTxt(enc("你好，世界")), "你好，世界");
});
test("decodeTxt refuses empty, blank, oversize, UTF-16, non-UTF-8, binary and over-long text", () => {
  const bad = (b: Uint8Array, re: RegExp) => assert.throws(() => decodeTxt(b), (e: any) => e instanceof TextImportError && re.test(e.message));
  bad(new Uint8Array(), /empty/);
  bad(enc("  \n "), /no text/);
  bad(new Uint8Array(MAX_TXT_BYTES + 1).fill(97), /larger than/);
  bad(new Uint8Array([0xff, 0xfe, 0x41, 0x00]), /UTF-16/);
  bad(new Uint8Array([0xa7, 0x41, 0xa6, 0x6e]), /UTF-8/); // Big5 bytes for 你好
  bad(enc("ab\u0000cd"), /binary/);
  bad(enc("a".repeat(MAX_BODY + 1)), /characters/);
  assert.equal(decodeTxt(enc("a".repeat(MAX_BODY))).length, MAX_BODY);
});
test("titleFromFileName", () => { assert.equal(titleFromFileName("My story.TXT"), "My story"); assert.equal(titleFromFileName("notes"), "notes"); });

function withForms() {
  const m = fixture();
  m.exec("INSERT INTO form(id,lexeme_id,text,lookup_key,script,locale,kind,source_record_id) VALUES('f1','e1','apple','apple','Latn','en','lemma','sr'),('f2','e1','appel','appel','Latn','en','variant','sr'),('f3','z3','白','白','Hant','zh-TW','lemma','sr'),('f4','z3','白','白','Hans','zh-CN','simplified','sr')");
  return m;
}
test("extractVocabulary en: dictionary words only, by frequency then first appearance, case-insensitive, variants merge; unknown words counted", async () => {
  const c = adapt(withForms()); const { db } = await userDb();
  const r = await extractVocabulary(c, db, "The Cat saw a cat and an apple. Apple pie! Appel? zzz", "en");
  assert.deepEqual(r.items.map((x) => [x.lexemeId, x.count]), [["e1", 3], ["e3", 2]]);
  assert.equal(r.totalWords, 12);
  assert.equal(r.unknownWords, 7); // The saw a and an pie zzz
});
test("extractVocabulary en: no stemming (an inflected form is not guessed), saved words excluded, other language's saves ignored", async () => {
  const c = adapt(withForms()); const { u, db } = await userDb();
  assert.deepEqual((await extractVocabulary(c, db, "cats apples", "en")).items, []);
  save(u, "en", "e3"); save(u, "zh", "e1");
  const r = await extractVocabulary(c, db, "cat apple", "en");
  assert.deepEqual(r.items.map((x) => x.lexemeId), ["e1"]);
});
test("extractVocabulary zh: longest match, Simplified variant resolves, noise-only entries dropped, glossless entries kept", async () => {
  const c = adapt(withForms()); const { db } = await userDb();
  const r = await extractVocabulary(c, db, "我喜歡杯子。杯子很好，白色的白。你好", "zh");
  const ids = r.items.map((x) => x.lexemeId);
  assert.ok(ids.includes("z2") && ids.includes("z3")); // 杯子 and 白
  assert.ok(!ids.includes("z1")); // 杯 alone is not in the text as a word (杯子 wins longest match)
  const simp = await extractVocabulary(c, db, "白", "zh");
  assert.deepEqual(simp.items.map((x) => x.lexemeId), ["z3"]); // z4 (surname only) is dropped as noise
});
test("extractVocabulary respects the limit and returns nothing for text without dictionary words", async () => {
  const c = adapt(withForms()); const { db } = await userDb();
  assert.equal((await extractVocabulary(c, db, "apple cat", "en", { limit: 1 })).items.length, 1);
  assert.deepEqual((await extractVocabulary(c, db, "!!! 123", "en")).items, []);
  assert.deepEqual((await extractVocabulary(c, db, "", "zh")).items, []);
});

import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const PACK = new URL("../../processed/phase0-real-device/20261219/content.sqlite", import.meta.url);
test("real pack: a Traditional and a Simplified sentence resolve to the same glossed words", { skip: !existsSync(PACK) && "NOT RUN: real pack missing" }, async () => {
  const c = adapt(new DatabaseSync(PACK.pathname, { readOnly: true })); const { db } = await userDb();
  const trad = await extractVocabulary(c, db, "我喜歡蘋果。", "zh");
  const simp = await extractVocabulary(c, db, "我喜欢苹果。", "zh");
  assert.ok(trad.items.length >= 3);
  assert.deepEqual(new Set(simp.items.map((x) => x.lemma ?? x.lexemeId)), new Set(trad.items.map((x) => x.lemma ?? x.lexemeId)));
  const en = await extractVocabulary(c, db, "The apple and the dog are here. I like the dog.", "en");
  assert.ok(en.items.length >= 2 && en.items[0].count >= 1);
});
