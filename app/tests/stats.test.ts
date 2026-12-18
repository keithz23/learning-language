import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { USER_SCHEMA_SQL } from "../src/lib/userSchema.ts";
import { migrateUserDb } from "../src/lib/migrate.ts";
import { computeStreak, startOfLocalDay } from "../src/lib/logic.ts";
import { currentStreak, reviewsToday } from "../src/lib/stats.ts";

const L = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi); // local time
const NOW = L(2026, 3, 10, 15);

test("computeStreak: empty, today only, multiple per day count once", () => {
  assert.equal(computeStreak([], NOW), 0);
  assert.equal(computeStreak([L(2026, 3, 10, 8)], NOW), 1);
  assert.equal(computeStreak([L(2026, 3, 10, 8), L(2026, 3, 10, 9), L(2026, 3, 10, 23, 59)], NOW), 1);
});
test("computeStreak: consecutive days, a gap breaks it, today not yet reviewed keeps yesterday's streak alive", () => {
  assert.equal(computeStreak([L(2026, 3, 10), L(2026, 3, 9), L(2026, 3, 8)], NOW), 3);
  assert.equal(computeStreak([L(2026, 3, 10), L(2026, 3, 8)], NOW), 1);
  assert.equal(computeStreak([L(2026, 3, 9), L(2026, 3, 8)], NOW), 2, "today empty, streak alive");
  assert.equal(computeStreak([L(2026, 3, 8), L(2026, 3, 7)], NOW), 0, "two days ago: broken");
});
test("computeStreak: local midnight boundaries and month/year/DST-spanning runs", () => {
  assert.equal(computeStreak([L(2026, 3, 10, 0, 0), L(2026, 3, 9, 23, 59)], L(2026, 3, 10, 0, 1)), 2);
  assert.equal(computeStreak([L(2026, 1, 1), L(2025, 12, 31), L(2025, 12, 30)], L(2026, 1, 1, 20)), 3);
  assert.equal(computeStreak([L(2026, 3, 30), L(2026, 3, 29), L(2026, 3, 28), L(2026, 3, 27)], L(2026, 3, 30, 20)), 4); // spans EU/US clock changes
});

async function setup() {
  const m = new DatabaseSync(":memory:"); m.exec(USER_SCHEMA_SQL);
  const db: any = {
    execAsync: async (s: string) => m.exec(s),
    getAllAsync: async (s: string, p: any[] = []) => m.prepare(s).all(...p),
    getFirstAsync: async (s: string, p: any[] = []) => m.prepare(s).get(...p) ?? null,
    runAsync: async (s: string, p: any[] = []) => ({ changes: Number(m.prepare(s).run(...p).changes) }),
  };
  await migrateUserDb(db);
  m.exec("INSERT INTO saved_word(id,content_ref,language_code,snapshot_json,status,created_at_utc) VALUES ('w','r','zh','{}','new','t'),('e','re','en','{}','new','t')");
  for (const [c, w, l] of [["cz", "w", "zh"], ["ce", "e", "en"]])
    m.prepare("INSERT INTO card(id,saved_word_id,language_code,content_ref,front,back,due_at_utc,scheduler_version,state_json,created_at_utc) VALUES (?,?,?,?,?,?,?,?,?,?)").run(c, w, l, "r", "f", "b", "t", "v", "{}", "t");
  let n = 0;
  const log = (card: string, when: Date, undone = false) =>
    m.prepare("INSERT INTO review_log(id,card_id,reviewed_at_utc,rating,scheduler_version,previous_state_json,next_state_json,undone_at_utc) VALUES (?,?,?,?,?,?,?,?)").run("l" + n++, card, when.toISOString(), 3, "v", "{}", "{}", undone ? "u" : null);
  return { db, log };
}

test("reviewsToday: counts only today's non-undone reviews of that language; start of day is inclusive", async () => {
  const { db, log } = await setup();
  const start = startOfLocalDay(NOW);
  log("cz", start); log("cz", L(2026, 3, 10, 14)); log("cz", L(2026, 3, 10, 9), true);
  log("cz", new Date(start.getTime() - 1)); log("ce", L(2026, 3, 10, 10));
  assert.equal(await reviewsToday(db, "zh", start), 2);
  assert.equal(await reviewsToday(db, "en", start), 1);
});

test("currentStreak: per language, ignores undone reviews", async () => {
  const { db, log } = await setup();
  log("cz", L(2026, 3, 10)); log("cz", L(2026, 3, 9)); log("cz", L(2026, 3, 8, 12), true); log("ce", L(2026, 3, 10));
  assert.equal(await currentStreak(db, "zh", NOW), 2);
  assert.equal(await currentStreak(db, "en", NOW), 1);
});
