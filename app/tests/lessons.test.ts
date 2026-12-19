import test from "node:test";
import assert from "node:assert/strict";
import { adapt, fixture, save, userDb } from "./fixtures.ts";
import { completeLesson, getLastLesson, lessonsCompleted, setLastLesson } from "../src/lib/lessons.ts";
import { getQueue, rateCard } from "../src/lib/cards.ts";
import { getDetail } from "../src/lib/contentDb.ts";
import { snapshotOf } from "../src/lib/saved.ts";
import { startOfLocalDay } from "../src/lib/logic.ts";

const T0 = new Date("2026-03-10T09:00:00.000Z");
const T1 = new Date("2026-03-10T09:05:00.000Z");
const counts = (u: any) => ({
  saved: u.prepare("SELECT COUNT(*) n FROM saved_word").get().n, cards: u.prepare("SELECT COUNT(*) n FROM card").get().n,
  logs: u.prepare("SELECT COUNT(*) n FROM review_log").get().n, decks: u.prepare("SELECT COUNT(*) n FROM deck").get().n,
});

test("completeLesson saves, adds to the default deck, creates one new card each, and records the lesson", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  const r = await completeLesson(c, db, { lang: "en", keep: ["e1", "e2", "e3"], packId: "fx", startedAt: T0, now: T1 });
  assert.deepEqual([r.added, r.alreadySaved, r.unavailable, r.cardsCreated], [3, 0, 0, 3]);
  assert.deepEqual(counts(u), { saved: 3, cards: 3, logs: 0, decks: 1 });
  assert.equal(u.prepare("SELECT name FROM deck").get().name, "Saved");
  assert.equal(u.prepare("SELECT COUNT(*) n FROM deck_word").get().n, 3);
  const st = JSON.parse(u.prepare("SELECT state_json s FROM card LIMIT 1").get().s);
  assert.equal(st.state, 0); // New: scheduling is untouched by the lesson itself
  const sess = u.prepare("SELECT * FROM study_session").get();
  assert.deepEqual([sess.activity, sess.language_code, sess.duration_seconds], ["lesson", "en", 300]);
  assert.equal(await lessonsCompleted(db, "en"), 1);
  assert.equal(await lessonsCompleted(db, "zh"), 0);
});

test("saved snapshot is identical to what the dictionary Save button stores", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  await completeLesson(c, db, { lang: "zh", keep: ["z6"], packId: "fx", startedAt: T0, now: T1 });
  const stored = JSON.parse(u.prepare("SELECT snapshot_json s FROM saved_word").get().s);
  assert.deepEqual(stored, snapshotOf((await getDetail(c, "z6"))!, "fx"));
});

test("repeating a lesson never duplicates words, cards or decks", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  await completeLesson(c, db, { lang: "en", keep: ["e1", "e2"], packId: "fx", startedAt: T0, now: T1 });
  const again = await completeLesson(c, db, { lang: "en", keep: ["e1", "e2", "e2"], packId: "fx", startedAt: T0, now: T1 });
  assert.deepEqual([again.added, again.alreadySaved, again.cardsCreated], [0, 2, 0]);
  assert.deepEqual(counts(u), { saved: 2, cards: 2, logs: 0, decks: 1 });
});

test("existing saved words, notes, cards and review history are preserved", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  await completeLesson(c, db, { lang: "en", keep: ["e1"], packId: "fx", startedAt: T0, now: T0 });
  u.prepare("UPDATE saved_word SET note = 'my note'").run();
  const card = u.prepare("SELECT id FROM card").get().id;
  await rateCard(db, { cardId: card, rating: 3, now: T0, eventId: "ev1" });
  const before = u.prepare("SELECT state_json s FROM card WHERE id=?").get(card).s;
  const r = await completeLesson(c, db, { lang: "en", keep: ["e1", "e4"], packId: "fx", startedAt: T0, now: T1 });
  assert.deepEqual([r.added, r.alreadySaved, r.cardsCreated], [1, 1, 1]);
  assert.equal(u.prepare("SELECT note FROM saved_word WHERE content_ref='e1'").get().note, "my note");
  assert.equal(u.prepare("SELECT state_json s FROM card WHERE id=?").get(card).s, before);
  assert.equal(counts(u).logs, 1);
});

test("languages stay independent: an English lesson leaves Chinese data alone; a wrong-language id is refused", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  await completeLesson(c, db, { lang: "zh", keep: ["z1"], packId: "fx", startedAt: T0, now: T0 });
  const zhBefore = u.prepare("SELECT * FROM card WHERE language_code='zh'").all();
  const r = await completeLesson(c, db, { lang: "en", keep: ["e1", "z2"], packId: "fx", startedAt: T0, now: T1 });
  assert.deepEqual([r.added, r.unavailable], [1, 1]);
  assert.deepEqual(u.prepare("SELECT * FROM card WHERE language_code='zh'").all(), zhBefore);
  assert.equal(u.prepare("SELECT COUNT(*) n FROM saved_word WHERE language_code='zh'").get().n, 1);
  assert.equal(u.prepare("SELECT COUNT(*) n FROM deck WHERE language_code='zh'").get().n, 1);
});

test("a failure part-way leaves nothing behind (atomic)", async () => {
  const m = fixture(); const real = adapt(m); const { u, db } = await userDb();
  let calls = 0;
  const flaky = { ...real, getFirstAsync: async (s: string, p: any[]) => { if (/FROM lexeme WHERE id/.test(s) && ++calls === 2) throw new Error("disk"); return real.getFirstAsync(s, p); } };
  await assert.rejects(completeLesson(flaky as any, db, { lang: "en", keep: ["e1", "e2", "e3"], packId: "fx", startedAt: T0, now: T1 }), /disk/);
  assert.deepEqual(counts(u), { saved: 0, cards: 0, logs: 0, decks: 0 });
  assert.equal(await lessonsCompleted(db, "en"), 0);
  const ok = await completeLesson(real, db, { lang: "en", keep: ["e1"], packId: "fx", startedAt: T0, now: T1 }); // and the db is still usable
  assert.equal(ok.added, 1);
});

test("lesson cards enter the normal FSRS queue, limited by the daily new-card quota", async () => {
  const c = adapt(fixture()); const { db } = await userDb();
  await completeLesson(c, db, { lang: "en", keep: ["e1", "e2", "e3", "e4"], packId: "fx", startedAt: T0, now: T1 });
  const q = await getQueue(db, { lang: "en", deckId: null, now: T1, dayStart: startOfLocalDay(T1), newLimit: 2 });
  assert.equal(q.length, 2);
  assert.ok(q.every((x) => x.isNew && x.lang === "en"));
  assert.equal((await getQueue(db, { lang: "zh", deckId: null, now: T1, dayStart: startOfLocalDay(T1), newLimit: 5 })).length, 0);
});

test("a word saved before the lesson is not saved again and a pre-saved zh word keeps its row", async () => {
  const c = adapt(fixture()); const { u, db } = await userDb();
  save(u, "zh", "z1");
  const r = await completeLesson(c, db, { lang: "zh", keep: ["z1", "z2"], packId: "fx", startedAt: T0, now: T1 });
  assert.deepEqual([r.added, r.alreadySaved], [1, 1]);
  assert.equal(u.prepare("SELECT id FROM saved_word WHERE content_ref='z1'").get().id, "sw-z1");
});

test("last lesson: round trip per language; malformed or unknown values are ignored", async () => {
  const { u, db } = await userDb();
  assert.equal(await getLastLesson(db, "en"), null);
  await setLastLesson(db, "en", { kind: "level", level: "B1" });
  await setLastLesson(db, "zh", { kind: "picks" });
  assert.deepEqual(await getLastLesson(db, "en"), { kind: "level", level: "B1" });
  assert.deepEqual(await getLastLesson(db, "zh"), { kind: "picks" });
  for (const bad of ["not json", '{"kind":"level","level":"Z9"}', '{"kind":"x"}', "null"]) {
    u.prepare("UPDATE setting SET value=? WHERE key='last_lesson_en'").run(bad);
    assert.equal(await getLastLesson(db, "en"), null, bad);
  }
});
