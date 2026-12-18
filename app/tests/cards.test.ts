import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { State } from "ts-fsrs";
import { USER_SCHEMA_SQL } from "../src/lib/userSchema.ts";
import { migrateUserDb } from "../src/lib/migrate.ts";
import * as C from "../src/lib/cards.ts";
import { createDeck, setDeckMembership } from "../src/lib/decks.ts";
import { formatInterval, startOfLocalDay } from "../src/lib/logic.ts";

const adapt = (db: DatabaseSync): any => ({
  execAsync: async (s: string) => db.exec(s),
  getAllAsync: async (s: string, p: any[] = []) => db.prepare(s).all(...p),
  getFirstAsync: async (s: string, p: any[] = []) => db.prepare(s).get(...p) ?? null,
  runAsync: async (s: string, p: any[] = []) => ({ changes: Number(db.prepare(s).run(...p).changes) }),
});
const T0 = new Date("2026-03-10T09:00:00.000Z");
const min = (n: number) => new Date(T0.getTime() + n * 60000);
const day = (n: number) => new Date(T0.getTime() + n * 86400000);
const SNAP = (l: string, g: string[] = ["gloss"]) => JSON.stringify({ lemma: l, readings: [], glosses: g, level: null, packId: "p" });

async function setup() {
  const m = new DatabaseSync(":memory:"); m.exec(USER_SCHEMA_SQL);
  const db = adapt(m); await migrateUserDb(db);
  let n = 0; // distinct save times: new cards are introduced oldest-saved first
  const word = (id: string, lang = "zh", snap = SNAP(id)) =>
    m.prepare("INSERT INTO saved_word(id,content_ref,language_code,snapshot_json,status,created_at_utc) VALUES (?,?,?,?,?,?)").run(id, "ref-" + id, lang, snap, "new", new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString());
  return { m, db, word };
}
const q = (db: any, o: Partial<Parameters<typeof C.getQueue>[1]> = {}) =>
  C.getQueue(db, { lang: "zh", deckId: null, now: T0, dayStart: startOfLocalDay(T0), newLimit: 5, ...o });
const logs = (m: DatabaseSync) => m.prepare("SELECT * FROM review_log ORDER BY reviewed_at_utc").all() as any[];

test("scheduler version string matches the installed ts-fsrs", () => {
  const v = JSON.parse(readFileSync(new URL("../node_modules/ts-fsrs/package.json", import.meta.url), "utf8")).version;
  assert.equal(C.SCHEDULER_VERSION, `ts-fsrs@${v}`);
});

test("state encode/decode round-trips; corrupt state is rejected", () => {
  const s = C.newCardState(T0);
  const d = C.decodeState(s);
  assert.equal(d.state, State.New);
  assert.equal(d.due.getTime(), T0.getTime());
  assert.equal(C.encodeState(d), s);
  for (const bad of ['{"due":"nope","stability":0,"difficulty":0,"reps":0,"lapses":0,"state":0}', '{"due":"2026-01-01T00:00:00Z","stability":"x","difficulty":0,"reps":0,"lapses":0,"state":0}', '{"due":"2026-01-01T00:00:00Z","stability":0,"difficulty":0,"reps":0,"lapses":0,"state":9}'])
    assert.throws(() => C.decodeState(bad));
});

test("ensureCards: one card per deck word, idempotent, per language, skips words in no deck, respects deck filter", async () => {
  const { m, db, word } = await setup();
  word("a"); word("b"); word("c"); word("e", "en");
  const d1 = await createDeck(db, "zh", "D1"), d2 = await createDeck(db, "zh", "D2"), de = await createDeck(db, "en", "E");
  await setDeckMembership(db, d1, "a", true); await setDeckMembership(db, d2, "b", true); await setDeckMembership(db, de, "e", true);
  assert.equal(await C.ensureCards(db, "zh", d1, T0), 1); // only a
  assert.equal(await C.ensureCards(db, "zh", null, T0), 1); // b (a exists); c is in no deck
  assert.equal(await C.ensureCards(db, "zh", null, T0), 0);
  assert.equal(await C.ensureCards(db, "en", null, T0), 1);
  const cards = m.prepare("SELECT saved_word_id w, language_code l, front, back, scheduler_version v FROM card ORDER BY w").all() as any[];
  assert.deepEqual(cards.map((c) => [c.w, c.l, c.front, c.back, c.v]), [["a", "zh", "a", "gloss", C.SCHEDULER_VERSION], ["b", "zh", "b", "gloss", C.SCHEDULER_VERSION], ["e", "en", "e", "gloss", C.SCHEDULER_VERSION]]);
});

async function oneCard() {
  const s = await setup(); s.word("a");
  await setDeckMembership(s.db, await createDeck(s.db, "zh", "D"), "a", true);
  await C.ensureCards(s.db, "zh", null, T0);
  const id = (s.m.prepare("SELECT id FROM card").get() as any).id as string;
  return { ...s, id };
}

test("rateCard: new card Good -> learning, logged with previous/next state; Easy -> review with day-scale interval", async () => {
  const { m, db, id } = await oneCard();
  const r = await C.rateCard(db, { cardId: id, rating: 3, now: T0, eventId: "e1" });
  assert.equal(r.status, "applied");
  assert.equal(r.state, State.Learning);
  assert.ok(r.due.getTime() > T0.getTime());
  const l = logs(m)[0];
  assert.equal(l.rating, 3); assert.equal(l.scheduler_version, C.SCHEDULER_VERSION); assert.equal(l.reviewed_at_utc, T0.toISOString());
  assert.equal(C.decodeState(l.previous_state_json).state, State.New);
  const row = m.prepare("SELECT due_at_utc d, state_json s FROM card WHERE id=?").get(id) as any;
  assert.equal(row.s, l.next_state_json);
  assert.equal(row.d, r.due.toISOString());
  const e = await C.rateCard(db, { cardId: id, rating: 4, now: min(5), eventId: "e2" });
  assert.equal(e.state, State.Review);
  assert.ok(e.due.getTime() - min(5).getTime() >= 86400000, "Easy graduates to at least a day");
});

test("rateCard: deterministic for the same state, rating and clock", async () => {
  const a = await oneCard(), b = await oneCard();
  // equal cards created at the same instant
  const ra = await C.rateCard(a.db, { cardId: a.id, rating: 2, now: min(1), eventId: "x" });
  const rb = await C.rateCard(b.db, { cardId: b.id, rating: 2, now: min(1), eventId: "x" });
  assert.equal(ra.due.getTime(), rb.due.getTime());
  const sa = (a.m.prepare("SELECT next_state_json s FROM review_log").get() as any).s;
  const sb = (b.m.prepare("SELECT next_state_json s FROM review_log").get() as any).s;
  assert.equal(sa, sb);
});

test("rateCard: the same event id applied twice changes nothing the second time (double tap)", async () => {
  const { m, db, id } = await oneCard();
  await C.rateCard(db, { cardId: id, rating: 3, now: T0, eventId: "e1" });
  const before = (m.prepare("SELECT state_json s FROM card").get() as any).s;
  const r2 = await C.rateCard(db, { cardId: id, rating: 1, now: min(1), eventId: "e1" });
  assert.equal(r2.status, "duplicate");
  assert.equal(logs(m).length, 1);
  assert.equal((m.prepare("SELECT state_json s FROM card").get() as any).s, before);
});

test("rateCard: failure after the log insert rolls everything back (no half-applied rating)", async () => {
  const { m, db, id } = await oneCard();
  m.exec("CREATE TRIGGER boom BEFORE UPDATE ON card BEGIN SELECT RAISE(ABORT,'disk full'); END");
  await assert.rejects(C.rateCard(db, { cardId: id, rating: 3, now: T0, eventId: "e1" }), /disk full/);
  assert.equal(logs(m).length, 0);
  assert.equal(C.decodeState((m.prepare("SELECT state_json s FROM card").get() as any).s).state, State.New);
  m.exec("DROP TRIGGER boom");
  assert.equal((await C.rateCard(db, { cardId: id, rating: 3, now: T0, eventId: "e2" })).status, "applied"); // connection usable after rollback
});

test("rateCard: unknown card is an error and leaves no log", async () => {
  const { m, db } = await oneCard();
  await assert.rejects(C.rateCard(db, { cardId: "nope", rating: 3, now: T0, eventId: "z" }), /not found/);
  assert.equal(logs(m).length, 0);
});

test("undoReview: restores state, flags the log row, keeps history; refuses repeat and superseded undo", async () => {
  const { m, db, id } = await oneCard();
  const s0 = (m.prepare("SELECT state_json s FROM card").get() as any).s;
  await C.rateCard(db, { cardId: id, rating: 3, now: T0, eventId: "e1" });
  assert.equal(await C.undoReview(db, { eventId: "e1", now: min(1) }), true);
  assert.equal((m.prepare("SELECT state_json s FROM card").get() as any).s, s0);
  assert.equal(logs(m).length, 1);
  assert.equal(logs(m)[0].undone_at_utc, min(1).toISOString());
  assert.equal(await C.undoReview(db, { eventId: "e1", now: min(2) }), false);
  await C.rateCard(db, { cardId: id, rating: 3, now: min(3), eventId: "e2" });
  await C.rateCard(db, { cardId: id, rating: 3, now: min(14), eventId: "e3" });
  assert.equal(await C.undoReview(db, { eventId: "e2", now: min(15) }), false, "e2 was superseded by e3");
  assert.equal(await C.undoReview(db, { eventId: "e3", now: min(15) }), true);
  assert.equal(await C.undoReview(db, { eventId: "missing", now: min(15) }), false);
});

test("getQueue: due boundary, ordering, new-card quota, undone first review frees quota, suspended skipped, languages separate", async () => {
  const { m, db, word } = await setup();
  for (const w of ["a", "b", "c", "d", "n1", "n2", "n3"]) word(w);
  word("e1", "en");
  const dz = await createDeck(db, "zh", "Z"), de = await createDeck(db, "en", "E");
  for (const w of ["a", "b", "c", "d", "n1", "n2", "n3"]) await setDeckMembership(db, dz, w, true);
  await setDeckMembership(db, de, "e1", true);
  await C.ensureCards(db, "zh", null, T0); await C.ensureCards(db, "en", null, T0);
  const cid = (w: string) => (m.prepare("SELECT id FROM card WHERE saved_word_id=?").get(w) as any).id as string;
  // graduate a, b, c, d with Easy three days ago (not counted against today's new quota)
  for (const w of ["a", "b", "c", "d"]) await C.rateCard(db, { cardId: cid(w), rating: 4, now: day(-3), eventId: "g" + w }); // introduced on an earlier day
  const dueAt = (w: string) => new Date((m.prepare("SELECT due_at_utc d FROM card WHERE saved_word_id=?").get(w) as any).d);
  m.prepare("UPDATE card SET due_at_utc=? WHERE saved_word_id='a'").run(min(10).toISOString());
  m.prepare("UPDATE card SET due_at_utc=? WHERE saved_word_id='b'").run(min(20).toISOString());
  m.prepare("UPDATE card SET suspended=1 WHERE saved_word_id='d'").run();
  const ids = async (now: Date, o = {}) => (await q(db, { now, dayStart: startOfLocalDay(day(30)), ...o })).map((c) => c.snapshot.lemma + (c.isNew ? "*" : ""));
  assert.deepEqual(await ids(min(9), { newLimit: 0 }), [], "nothing due before the boundary");
  assert.deepEqual(await ids(min(10), { newLimit: 0 }), ["a"], "exactly due is included");
  assert.deepEqual(await ids(min(10) , { newLimit: 0 }).then((x) => x.length), 1);
  assert.deepEqual(await ids(min(20), { newLimit: 0 }), ["a", "b"], "oldest due first");
  assert.ok(dueAt("c").getTime() > min(20).getTime());
  assert.deepEqual(await ids(min(20), { newLimit: 2 }), ["a", "b", "n1*", "n2*"], "new cards after reviews, capped by newLimit");
  assert.deepEqual((await q(db, { lang: "en", newLimit: 5 })).map((c) => c.snapshot.lemma), ["e1"], "languages are separate queues");
  // quota: introduce n1 today -> only newLimit-1 left; undoing it frees the slot
  await C.rateCard(db, { cardId: cid("n1"), rating: 3, now: min(21), eventId: "ev-n1" });
  const today = startOfLocalDay(min(21));
  const fresh = async () => (await q(db, { now: min(21), dayStart: today, newLimit: 2 })).filter((c) => c.isNew).map((c) => c.snapshot.lemma);
  assert.deepEqual(await fresh(), ["n2"]);
  await C.undoReview(db, { eventId: "ev-n1", now: min(22) });
  assert.deepEqual(await fresh(), ["n1", "n2"]);
  // a first review made before today's start does not count against today's quota
  assert.equal(await C.newIntroducedToday(db, "zh", day(10)), 0);
});

test("deckStudyCounts: per-deck due and new, new capped by the shared daily quota", async () => {
  const { m, db, word } = await setup();
  word("a"); word("b"); word("c");
  const d1 = await createDeck(db, "zh", "A"), d2 = await createDeck(db, "zh", "B");
  await setDeckMembership(db, d1, "a", true); await setDeckMembership(db, d1, "b", true); await setDeckMembership(db, d2, "b", true); await setDeckMembership(db, d2, "c", true);
  await C.ensureCards(db, "zh", null, T0);
  const cid = (w: string) => (m.prepare("SELECT id FROM card WHERE saved_word_id=?").get(w) as any).id as string;
  await C.rateCard(db, { cardId: cid("a"), rating: 4, now: T0, eventId: "x" });
  m.prepare("UPDATE card SET due_at_utc=? WHERE saved_word_id='a'").run(T0.toISOString());
  const r = await C.deckStudyCounts(db, { lang: "zh", now: min(1), dayStart: startOfLocalDay(day(5)), newLimit: 1 });
  const by = Object.fromEntries(r.decks.map((d) => [d.name, [d.due, d.fresh]]));
  assert.deepEqual(by, { A: [1, 1], B: [0, 1] }); // b is new in both decks (counted once per deck, capped to quota 1)
  assert.deepEqual(r.total, { due: 1, fresh: 1 }); // distinct cards, capped
});

test("sessions: start/end record duration; removeSavedWord deletes the word's cards, logs and memberships only", async () => {
  const { m, db, word } = await setup();
  word("a"); word("b");
  const d = await createDeck(db, "zh", "D");
  await setDeckMembership(db, d, "a", true); await setDeckMembership(db, d, "b", true);
  await C.ensureCards(db, "zh", null, T0);
  const cid = (w: string) => (m.prepare("SELECT id FROM card WHERE saved_word_id=?").get(w) as any).id as string;
  await C.rateCard(db, { cardId: cid("a"), rating: 3, now: T0, eventId: "ea" });
  await C.rateCard(db, { cardId: cid("b"), rating: 3, now: T0, eventId: "eb" });
  assert.deepEqual(await C.cardStatsForWord(db, "a"), { cards: 1, reviews: 1 });
  await C.removeSavedWord(db, "a");
  assert.equal((m.prepare("SELECT count(*) n FROM saved_word").get() as any).n, 1);
  assert.equal((m.prepare("SELECT count(*) n FROM card").get() as any).n, 1);
  assert.equal(logs(m).length, 1);
  assert.equal((m.prepare("SELECT count(*) n FROM deck_word").get() as any).n, 1);
  const sid = await C.startSession(db, "zh", T0);
  await C.endSession(db, sid, T0, min(7));
  assert.equal((m.prepare("SELECT duration_seconds d, activity a FROM study_session").get() as any).d, 420);
});

test("formatInterval and startOfLocalDay", () => {
  assert.deepEqual([30e3, 60e3, 10 * 60e3, 3 * 3600e3, 3 * 86400e3, 45 * 86400e3, 400 * 86400e3].map(formatInterval), ["<1 min", "1 min", "10 min", "3 h", "3 d", "2 mo", "1.1 y"]);
  const d = startOfLocalDay(new Date(2026, 2, 10, 23, 59, 59));
  assert.deepEqual([d.getHours(), d.getMinutes(), d.getDate()], [0, 0, 10]);
});
