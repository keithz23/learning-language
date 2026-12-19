import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { userDb } from "./fixtures.ts";
import * as L from "../src/lib/library.ts";
import * as S from "../src/lib/readingState.ts";
import { LATEST_USER_SCHEMA } from "../src/lib/migrate.ts";
import type { PackPassage } from "../src/lib/readingPack.ts";

const P = (o: Partial<PackPassage>): PackPassage => ({ id: "p", slug: "s", lang: "en", title: "T", titleAlt: null, summary: null, topicSlug: null, topicTitle: null, levelLabel: null, levelScale: null, curated: false,
  unitKind: "word", unitCount: 100, estMinutes: 1, reviewedBy: "x", reviewedOn: "2026-12-19", packId: "pk", packVersion: "1", ...o });
const st = (o: Partial<L.ReadState>): L.ReadState => ({ ...L.EMPTY_STATE, ...o });
const items = () => [
  L.fromPassage(P({ id: "a", title: "Zoo", topicSlug: "animals", topicTitle: "Animals", levelLabel: "A1", levelScale: "reading-curated", curated: true }), st({ position: 3, total: 10, lastReadAt: "2026-12-19T10:00:00Z" })),
  L.fromPassage(P({ id: "b", title: "Bank", topicSlug: "money", topicTitle: "Money", levelLabel: "B1", levelScale: "fx" }), st({ completedAt: "2026-12-18T00:00:00Z", position: 5, total: 5, lastReadAt: "2026-12-18T10:00:00Z", bookmarked: true })),
  L.fromText({ id: "t1", language_code: "en", title: "Mine old", created_at_utc: "2026-12-01T00:00:00Z" }, 500),
  L.fromText({ id: "t2", language_code: "en", title: "Mine new", created_at_utc: "2026-12-10T00:00:00Z" }, 90, st({ position: 1, total: 4, lastReadAt: "2026-12-19T12:00:00Z" })),
];

test("schema v6+ adds reading_state without touching existing tables", async () => {
  assert.ok(LATEST_USER_SCHEMA >= 6);
  const { db } = (await userDb()) as any;
  const cols = (await db.getAllAsync("PRAGMA table_info(reading_state)")).map((c: any) => c.name);
  assert.deepEqual(cols, ["source_kind", "source_id", "language_code", "position", "total", "bookmarked", "completed_at_utc", "last_read_at_utc", "seconds_read"]);
});

test("status and progress", () => {
  assert.equal(L.statusOf(L.EMPTY_STATE), "new");
  assert.equal(L.statusOf(st({ position: 2, total: 9 })), "inProgress");
  assert.equal(L.statusOf(st({ completedAt: "x", position: 0 })), "done");
  assert.equal(L.progressOf(st({ position: 3, total: 12 })), 0.25);
  assert.equal(L.progressOf(st({ position: 30, total: 12 })), 1);
  assert.equal(L.progressOf(st({ completedAt: "x" })), 1);
  assert.equal(L.progressOf(L.EMPTY_STATE), 0);
});

test("library items: curated level never reads as official; imported texts carry no level or time estimate", () => {
  const [a, b, t1] = items();
  assert.equal(a.level, "Reading (curated) A1"); assert.ok(a.levelCurated);
  assert.equal(b.level, "fx B1"); assert.ok(!b.levelCurated);
  assert.equal(a.timeText, "about 1 min");
  assert.equal(t1.level, null); assert.equal(t1.timeText, null); assert.equal(t1.lengthText, "500 characters");
});

test("filters: scope, topic, level, status; facets; saved = bookmarked", () => {
  const all = items();
  const f = (o: Partial<L.Filter>) => L.applyFilter(all, { ...L.NO_FILTER, ...o }).map((i) => i.id);
  assert.deepEqual(f({}), ["a", "b", "t1", "t2"]);
  assert.deepEqual(f({ scope: "builtin" }), ["a", "b"]);
  assert.deepEqual(f({ scope: "mine" }), ["t1", "t2"]);
  assert.deepEqual(f({ scope: "saved" }), ["b"]);
  assert.deepEqual(f({ topic: "money" }), ["b"]);
  assert.deepEqual(f({ level: "Reading (curated) A1" }), ["a"]);
  assert.deepEqual(f({ status: "inProgress" }), ["a", "t2"]);
  assert.deepEqual(f({ status: "done" }), ["b"]);
  assert.deepEqual(f({ status: "new" }), ["t1"]);
  assert.deepEqual(f({ scope: "builtin", status: "done", topic: "animals" }), []);
  assert.deepEqual(L.facets(all), { topics: [{ slug: "animals", title: "Animals" }, { slug: "money", title: "Money" }], levels: ["Reading (curated) A1", "fx B1"] });
});

test("continue reading is the latest started, unfinished item; recent includes finished", () => {
  const all = items();
  assert.equal(L.continueReading(all)?.id, "t2");
  assert.deepEqual(L.recentlyRead(all).map((i) => i.id), ["t2", "a", "b"]);
  assert.equal(L.continueReading(all.filter((i) => i.id === "b")), null);
  assert.deepEqual(L.recentlyRead(all, 1).map((i) => i.id), ["t2"]);
});

test("default order: built-in by title, then own texts newest first", () => {
  assert.deepEqual(L.sortLibrary(items()).map((i) => i.id), ["b", "a", "t2", "t1"]);
});

test("progress, bookmarks and finish state persist and are independent per language", async () => {
  const { db } = (await userDb()) as any;
  const t0 = new Date("2026-12-19T10:00:00Z");
  assert.deepEqual(await S.getState(db, "pack", "p1"), L.EMPTY_STATE);
  await S.savePosition(db, "pack", "p1", "en", 4, 10, t0);
  await S.savePosition(db, "pack", "p2", "zh", 1, 8, t0);
  let s = await S.getState(db, "pack", "p1");
  assert.deepEqual([s.position, s.total, s.completedAt, s.bookmarked], [4, 10, null, false]);
  assert.equal([...(await S.stateMap(db, "en")).keys()].join(), "pack:p1");
  assert.equal([...(await S.stateMap(db, "zh")).keys()].join(), "pack:p2");
  await S.setBookmark(db, "pack", "p1", "en", true);
  await S.savePosition(db, "pack", "p1", "en", 10, 10, new Date("2026-12-19T11:00:00Z"));
  s = await S.getState(db, "pack", "p1");
  assert.ok(s.bookmarked); assert.equal(s.completedAt, "2026-12-19T11:00:00.000Z");
  await S.savePosition(db, "pack", "p1", "en", 2, 10, new Date("2026-12-19T12:00:00Z")); // reading again from the middle
  s = await S.getState(db, "pack", "p1");
  assert.equal(s.position, 2); assert.equal(s.completedAt, "2026-12-19T11:00:00.000Z"); assert.ok(L.statusOf(s) === "done");
  await S.restart(db, "pack", "p1");
  assert.equal((await S.getState(db, "pack", "p1")).position, 0);
  await S.savePosition(db, "text", "p1", "en", 1, 2, t0); // same id, other kind: separate row
  assert.equal((await S.getState(db, "text", "p1")).position, 1);
  await S.forget(db, "pack", "p1");
  assert.deepEqual(await S.getState(db, "pack", "p1"), L.EMPTY_STATE);
});

test("savePosition clamps and bookmark-before-reading creates a row that is not 'in progress'", async () => {
  const { db } = (await userDb()) as any;
  await S.setBookmark(db, "text", "x", "en", true);
  const s0 = await S.getState(db, "text", "x");
  assert.ok(s0.bookmarked); assert.equal(L.statusOf(s0), "new"); assert.equal(s0.lastReadAt, null);
  await S.savePosition(db, "text", "x", "en", -5, 3);
  assert.equal((await S.getState(db, "text", "x")).position, 0);
  await S.savePosition(db, "text", "x", "en", 99, 3);
  assert.equal((await S.getState(db, "text", "x")).position, 3);
});

test("reading sessions share study_session; accidental opens are ignored", async () => {
  const { db } = (await userDb()) as any;
  await S.savePosition(db, "pack", "p1", "en", 1, 4);
  await S.recordReadingSession(db, "pack", "p1", "en", new Date("2026-12-19T10:00:00Z"), 2);
  await S.recordReadingSession(db, "pack", "p1", "en", new Date("2026-12-19T10:00:00Z"), 95);
  const rows = await db.getAllAsync("SELECT activity, duration_seconds AS d, language_code AS l FROM study_session");
  assert.deepEqual(rows.map((r: any) => ({ ...r })), [{ activity: "reading", d: 95, l: "en" }]);
  assert.equal((await S.getState(db, "pack", "p1")).secondsRead, 95);
});

test("resume and save positions map between units and paragraphs", () => {
  const starts = [0, 3, 5, 9]; // 4 paragraphs, 12 sentences
  assert.equal(L.resumeParagraph(starts, 0, 12), 0);
  assert.equal(L.resumeParagraph(starts, 3, 12), 1);
  assert.equal(L.resumeParagraph(starts, 4, 12), 1);
  assert.equal(L.resumeParagraph(starts, 9, 12), 3);
  assert.equal(L.resumeParagraph(starts, 12, 12), 0); // finished: reopen at the top
  assert.equal(L.resumeParagraph(starts, 99, 12), 0);
  assert.equal(L.resumeParagraph([], 5, 12), 0);
  assert.equal(L.positionToSave(starts, 1, 2, 12), 3);
  assert.equal(L.positionToSave(starts, 2, 3, 12), 12); // last paragraph visible = reached the end
  assert.equal(L.positionToSave(starts, 0, 0, 12), 0);
  assert.equal(L.positionToSave(starts, 9, 1, 12), 9);
  assert.equal(L.positionToSave([], 0, 0, 0), 0);
});
