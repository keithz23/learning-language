import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { USER_SCHEMA_SQL } from "../src/lib/userSchema.ts";
import { LATEST_USER_SCHEMA, migrateUserDb } from "../src/lib/migrate.ts";
import * as D from "../src/lib/decks.ts";

const adapt = (db: DatabaseSync): any => ({
  execAsync: async (sql: string) => db.exec(sql),
  getAllAsync: async (sql: string, p: any[] = []) => db.prepare(sql).all(...p),
  getFirstAsync: async (sql: string, p: any[] = []) => db.prepare(sql).get(...p) ?? null,
  runAsync: async (sql: string, p: any[] = []) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
});
const v1 = () => { const m = new DatabaseSync(":memory:"); m.exec(USER_SCHEMA_SQL); return m; };
const ver = (m: DatabaseSync) => (m.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get() as any).value;
const cols = (m: DatabaseSync, t: string) => (m.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((c) => c.name);
const word = (m: DatabaseSync, id: string, lang = "zh") =>
  m.prepare("INSERT INTO saved_word(id,content_ref,language_code,snapshot_json,status,created_at_utc) VALUES (?,?,?,?,?,?)").run(id, "ref-" + id, lang, '{"lemma":"x","readings":[],"glosses":[],"level":null,"packId":"p"}', "new", "2026-01-01T00:00:00Z");

test("migration: fresh install reaches latest version with deck tables", async () => {
  const m = v1(); const db = adapt(m);
  assert.equal(ver(m), "1");
  assert.equal(await migrateUserDb(db), LATEST_USER_SCHEMA);
  assert.equal(ver(m), String(LATEST_USER_SCHEMA));
  assert.ok(cols(m, "saved_word").includes("note"));
  assert.deepEqual(cols(m, "deck_word").sort(), ["added_at_utc", "deck_id", "saved_word_id"]);
});

test("migration: existing v1 data (words, cards, review log) is preserved; second run is a no-op", async () => {
  const m = v1(); const db = adapt(m);
  word(m, "w1"); word(m, "w2", "en");
  m.prepare("INSERT INTO card VALUES (?,?,?,?,?,?,?,?,?,?,?)").run("c1", "w1", "zh", "r", "f", "b", "2026-01-02T00:00:00Z", "s1", "{}", "2026-01-01T00:00:00Z", 0);
  m.prepare("INSERT INTO review_log VALUES (?,?,?,?,?,?,?)").run("l1", "c1", "2026-01-02T00:00:00Z", 3, "s1", "{}", "{}");
  const before = JSON.stringify(m.prepare("SELECT id,content_ref,language_code,snapshot_json,status,created_at_utc FROM saved_word ORDER BY id").all());
  await migrateUserDb(db);
  assert.equal(JSON.stringify(m.prepare("SELECT id,content_ref,language_code,snapshot_json,status,created_at_utc FROM saved_word ORDER BY id").all()), before);
  assert.equal((m.prepare("SELECT note FROM saved_word WHERE id='w1'").get() as any).note, null);
  assert.equal((m.prepare("SELECT count(*) n FROM card").get() as any).n, 1);
  assert.equal((m.prepare("SELECT count(*) n FROM review_log").get() as any).n, 1);
  assert.equal(await migrateUserDb(db), LATEST_USER_SCHEMA); // idempotent
});

test("migration: a failing step rolls back completely and leaves version 1", async () => {
  const m = v1(); const db = adapt(m);
  word(m, "w1");
  m.exec("CREATE TABLE deck(x)"); // collides with the migration's CREATE TABLE deck
  await assert.rejects(migrateUserDb(db));
  assert.equal(ver(m), "1");
  assert.ok(!cols(m, "saved_word").includes("note"), "ALTER must be rolled back");
  assert.equal((m.prepare("SELECT count(*) n FROM saved_word").get() as any).n, 1);
});

test("migration: data from a newer app version is refused untouched", async () => {
  const m = v1(); const db = adapt(m);
  m.exec(`UPDATE schema_meta SET value='${LATEST_USER_SCHEMA + 1}' WHERE key='schema_version'`);
  await assert.rejects(migrateUserDb(db), /newer version/);
  assert.equal(ver(m), String(LATEST_USER_SCHEMA + 1));
});

test("migration: a stale version read (another connection already migrated) does not re-apply or fail", async () => {
  const m = v1(); const db = adapt(m);
  await migrateUserDb(db);
  let first = true;
  const stale = { ...db, getFirstAsync: async (sql: string, p?: any[]) => (first && sql.includes("schema_version") ? ((first = false), { value: "1" }) : db.getFirstAsync(sql, p)) };
  assert.equal(await migrateUserDb(stale as any), LATEST_USER_SCHEMA);
  assert.equal(ver(m), String(LATEST_USER_SCHEMA));
});

test("migration 003: pre-existing words join the default deck; words already in a deck and an existing Saved deck are respected; no empty decks invented", async () => {
  const m = v1(); const db = adapt(m);
  word(m, "a1"); word(m, "a2"); word(m, "e1", "en");
  m.exec("UPDATE schema_meta SET value='1'"); // v1 state, then migrate step by step to 2 only
  const { USER_MIGRATIONS } = await import("../src/lib/userMigrations.ts");
  m.exec("BEGIN"); m.exec(USER_MIGRATIONS[0].sql); m.exec("COMMIT"); // v2
  m.exec("INSERT INTO deck(id,language_code,name,created_at_utc) VALUES ('mine','zh','Mine','t'),('sv','zh','saved','t')"); // user deck + existing 'Saved' (any case)
  m.exec("INSERT INTO deck_word VALUES ('mine','a2','t')");
  await migrateUserDb(db);
  assert.equal(ver(m), String(LATEST_USER_SCHEMA));
  const inDecks = (id: string) => (m.prepare("SELECT d.language_code l, d.name n FROM deck_word w JOIN deck d ON d.id=w.deck_id WHERE w.saved_word_id=? ORDER BY n").all(id) as any[]).map((r) => r.l + ":" + r.n);
  assert.deepEqual(inDecks("a1"), ["zh:saved"]); // reuses the existing deck (NOCASE), no duplicate created
  assert.deepEqual(inDecks("a2"), ["zh:Mine"]); // already in a deck: untouched
  assert.deepEqual(inDecks("e1"), ["en:Saved"]);
  assert.equal((m.prepare("SELECT count(*) n FROM deck").get() as any).n, 3);
  assert.equal(await migrateUserDb(db), LATEST_USER_SCHEMA);
  assert.equal((m.prepare("SELECT count(*) n FROM deck_word").get() as any).n, 3); // idempotent
});

test("migration 003: a database with no saved words gets no decks", async () => {
  const m = v1(); await migrateUserDb(adapt(m));
  assert.equal((m.prepare("SELECT count(*) n FROM deck").get() as any).n, 0);
});

const ready = async () => { const m = v1(); const db = adapt(m); await migrateUserDb(db); return { m, db }; };

test("decks: name validation, case-insensitive uniqueness per language, same name allowed across languages", async () => {
  const { db } = await ready();
  await assert.rejects(D.createDeck(db, "zh", "   "), { code: "empty" });
  await assert.rejects(D.createDeck(db, "zh", "x".repeat(41)), { code: "too-long" });
  const id = await D.createDeck(db, "zh", "  Food   words ");
  assert.deepEqual((await D.listDecks(db, "zh")).map((d) => d.name), ["Food words"]);
  await assert.rejects(D.createDeck(db, "zh", "food WORDS"), { code: "duplicate" });
  await D.createDeck(db, "en", "food words"); // other language: fine
  await assert.rejects(D.renameDeck(db, id, "  "), { code: "empty" });
  await D.createDeck(db, "zh", "Travel");
  await assert.rejects(D.renameDeck(db, id, "travel"), { code: "duplicate" });
  await D.renameDeck(db, id, "Food");
  assert.equal((await D.getDeck(db, id))!.name, "Food");
  await assert.rejects(D.renameDeck(db, "nope", "Zed"), { code: "missing" });
});

test("decks: default deck is created once; membership, counts, delete keeps saved words", async () => {
  const { m, db } = await ready();
  word(m, "w1"); word(m, "w2");
  const d1 = await D.ensureDefaultDeck(db, "zh");
  assert.equal(await D.ensureDefaultDeck(db, "zh"), d1);
  const d2 = await D.createDeck(db, "zh", "Extra");
  await D.setDeckMembership(db, d1, "w1", true);
  await D.setDeckMembership(db, d1, "w1", true); // idempotent
  await D.setDeckMembership(db, d1, "w2", true);
  await D.setDeckMembership(db, d2, "w1", true);
  assert.deepEqual((await D.listDecks(db, "zh")).map((d) => [d.name, d.count]), [["Saved", 2], ["Extra", 1]]);
  assert.deepEqual((await D.deckIdsForWord(db, "w1")).sort(), [d1, d2].sort());
  assert.deepEqual((await D.listDeckWords(db, d1)).map((w) => w.id).sort(), ["w1", "w2"]);
  await D.setDeckMembership(db, d1, "w2", false);
  assert.equal((await D.listDeckWords(db, d1)).length, 1);
  await D.deleteDeck(db, d1);
  assert.equal((m.prepare("SELECT count(*) n FROM saved_word").get() as any).n, 2, "words survive deck deletion");
  assert.equal((m.prepare("SELECT count(*) n FROM deck_word WHERE deck_id=?").get(d1) as any).n, 0);
  assert.deepEqual(await D.deckIdsForWord(db, "w1"), [d2]);
});

test("decks: foreign keys hold (no membership for unknown word/deck; deleting a word removes memberships)", async () => {
  const { m, db } = await ready();
  word(m, "w1");
  const d = await D.createDeck(db, "zh", "A");
  await assert.rejects(D.setDeckMembership(db, d, "ghost", true));
  await assert.rejects(D.setDeckMembership(db, "ghost", "w1", true));
  await D.setDeckMembership(db, d, "w1", true);
  m.exec("DELETE FROM saved_word WHERE id='w1'");
  assert.equal((await D.listDecks(db, "zh"))[0].count, 0);
});

test("notes: trimmed, capped, blank clears, per word", async () => {
  const { m, db } = await ready();
  word(m, "w1"); word(m, "w2");
  assert.equal(await D.setNote(db, "w1", "  my meaning  "), "my meaning");
  assert.equal((await D.getSavedByRef(db, "zh", "ref-w1"))!.note, "my meaning");
  assert.equal((await D.getSavedByRef(db, "zh", "ref-w2"))!.note, null);
  assert.equal((await D.setNote(db, "w1", "y".repeat(900)))!.length, D.MAX_NOTE);
  assert.equal(await D.setNote(db, "w1", "   "), null);
  assert.equal(await D.getSavedByRef(db, "en", "ref-w1"), null);
});
