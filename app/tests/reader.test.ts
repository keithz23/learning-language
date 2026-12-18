import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { USER_SCHEMA_SQL } from "../src/lib/userSchema.ts";
import { migrateUserDb } from "../src/lib/migrate.ts";
import { addText, candidateKeys, deleteText, getText, knownHeadwords, listTexts, MAX_BODY, ReaderError, tokenize } from "../src/lib/reader.ts";

const adapt = (db: DatabaseSync): any => ({
  execAsync: async (s: string) => db.exec(s),
  getAllAsync: async (s: string, p: any[] = []) => db.prepare(s).all(...p),
  getFirstAsync: async (s: string, p: any[] = []) => db.prepare(s).get(...p) ?? null,
  runAsync: async (s: string, p: any[] = []) => ({ changes: Number(db.prepare(s).run(...p).changes) }),
});
const words = (t: { text: string; word: boolean }[]) => t.filter((x) => x.word).map((x) => x.text);

test("zh: greedy longest match, unknown characters and punctuation stay plain, text is preserved", () => {
  const known = new Set(["你好", "你", "好", "世界", "中文"]);
  const t = tokenize("你好，世界！學中文。", "zh", known);
  assert.deepEqual(words(t), ["你好", "世界", "中文"]);
  assert.equal(t.map((x) => x.text).join(""), "你好，世界！學中文。");
  assert.deepEqual(words(tokenize("你好", "zh", new Set(["你", "好"]))), ["你", "好"], "falls back to single characters");
  assert.deepEqual(words(tokenize("你好", "zh", new Set())), []);
});
test("zh: surrogate-pair (rare) characters do not break matching and Latin/digits pass through", () => {
  const t = tokenize("A1 𠮷野家 ok", "zh", new Set(["野家"]));
  assert.equal(t.map((x) => x.text).join(""), "A1 𠮷野家 ok");
  assert.deepEqual(words(t), ["野家"]);
});
test("en: words incl. apostrophes and hyphens; punctuation and digits plain; round-trips", () => {
  const s = "It's a well-known fact, isn’t it? 42 times.";
  const t = tokenize(s, "en", new Set());
  assert.deepEqual(words(t), ["It's", "a", "well-known", "fact", "isn’t", "it", "times"]);
  assert.equal(t.map((x) => x.text).join(""), s);
  assert.deepEqual(tokenize("", "en", new Set()), []);
});
test("candidateKeys: substrings up to the length cap, only inside Chinese runs", () => {
  const k = candidateKeys("你好a世界");
  for (const x of ["你", "好", "你好", "世", "界", "世界"]) assert.ok(k.has(x), x);
  assert.ok(!k.has("好a") && !k.has("a"));
  assert.equal(candidateKeys("一二三四五六七八九十").has("一二三四五六七八九"), false, "9 chars exceeds the cap");
  assert.equal(candidateKeys("一二三四五六七八九十").has("一二三四五六七八"), true);
});
test("knownHeadwords: finds zh lexemes and variant forms, ignores en, handles more keys than one chunk", async () => {
  const m = new DatabaseSync(":memory:");
  m.exec(`CREATE TABLE lexeme(id TEXT, language_code TEXT, lookup_key TEXT); CREATE TABLE form(lexeme_id TEXT, lookup_key TEXT);
    INSERT INTO lexeme VALUES ('1','zh','你好'),('2','en','hello'),('3','zh','世界'); INSERT INTO form VALUES ('3','世间');`);
  const keys = new Set(["你好", "hello", "世间", "x"]);
  for (let i = 0; i < 900; i++) keys.add("k" + i);
  assert.deepEqual([...(await knownHeadwords(adapt(m), keys))].sort(), ["世间", "你好"].sort());
});
test("reader texts: add/list/get/delete, limits, default title, language separation", async () => {
  const m = new DatabaseSync(":memory:"); m.exec(USER_SCHEMA_SQL);
  const db = adapt(m); await migrateUserDb(db);
  const id = await addText(db, "zh", "  ", "第一行文字\r\n第二行", new Date("2026-01-01T00:00:00Z"));
  const got = await getText(db, id);
  assert.equal(got?.body, "第一行文字\n第二行");
  assert.equal(got?.title, "第一行文字");
  await addText(db, "en", "Hello", "hi there");
  assert.equal((await listTexts(db, "zh")).length, 1);
  assert.equal((await listTexts(db, "zh"))[0].body, "", "list does not load bodies");
  await assert.rejects(addText(db, "zh", "t", "   "), ReaderError);
  await assert.rejects(addText(db, "zh", "t", "字".repeat(MAX_BODY + 1)), ReaderError);
  await addText(db, "zh", "t".repeat(200), "字".repeat(MAX_BODY));
  assert.equal((await listTexts(db, "zh")).find((x) => x.title.startsWith("tt"))!.title.length, 80);
  await deleteText(db, id);
  assert.equal(await getText(db, id), null);
});
