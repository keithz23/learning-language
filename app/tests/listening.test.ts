import test from "node:test";
import assert from "node:assert/strict";
import { userDb } from "./fixtures.ts";
import * as L from "../src/lib/listening.ts";
import { parseAudioPrefs, saveAudioPrefs, loadAudioPrefs, DEFAULT_AUDIO } from "../src/lib/audioPrefs.ts";
import { continueReading, statusOf, progressOf } from "../src/lib/library.ts";
import { LATEST_USER_SCHEMA } from "../src/lib/migrate.ts";

const T0 = new Date("2026-12-20T10:00:00Z");

test("schema v8 adds three tables without touching earlier ones", async () => {
  assert.ok(LATEST_USER_SCHEMA >= 8);
  const { db } = (await userDb()) as any;
  for (const t of ["listening_state", "dictation_attempt", "shadow_recording", "reading_state", "quiz_result"]) assert.ok(await db.getFirstAsync("SELECT name FROM sqlite_master WHERE name = ?", [t]), t);
});

test("listening progress persists per item and per language, and maps onto the reading library logic", async () => {
  const { db } = (await userDb()) as any;
  await L.saveListeningPosition(db, "pack", "p1", "en", 3, 10, T0);
  await L.saveListeningPosition(db, "pack", "p2", "zh", 2, 5, T0);
  const en = await L.listeningMap(db, "en"), zh = await L.listeningMap(db, "zh");
  assert.deepEqual([...en.keys()], ["pack:p1"]);
  assert.deepEqual([...zh.keys()], ["pack:p2"]);
  const s = en.get("pack:p1")!;
  assert.equal(statusOf(s), "inProgress");
  assert.equal(progressOf(s), 0.3);
  // reading and listening are independent
  assert.equal((await db.getAllAsync("SELECT * FROM reading_state")).length, 0);
  await L.saveListeningPosition(db, "pack", "p1", "en", 10, 10, new Date(T0.getTime() + 1000));
  await L.saveListeningPosition(db, "pack", "p1", "en", 2, 10, new Date(T0.getTime() + 2000));
  const done = await L.getListening(db, "pack", "p1");
  assert.ok(done.completedAt, "going back does not un-finish");
  assert.equal(done.position, 2);
});

test("time, plays and dictation/shadowing sessions land in the existing study_session and listening_state", async () => {
  const { db } = (await userDb()) as any;
  await L.countPlay(db, "pack", "p1", "en", 10, T0);
  await L.countPlay(db, "pack", "p1", "en", 10, T0);
  await L.recordActivity(db, "listening", "en", T0, 90, "pack", "p1");
  await L.recordActivity(db, "listening", "en", T0, 2, "pack", "p1"); // too short to count
  await L.recordActivity(db, "dictation", "en", T0, 40);
  await L.recordActivity(db, "shadowing", "zh", T0, 30);
  const st = await L.listeningStats(db, "en");
  assert.equal(st.secondsListened, 90);
  assert.equal(st.sessions, 1);
  assert.equal((await db.getFirstAsync("SELECT plays, seconds_listened AS s FROM listening_state WHERE source_id = 'p1'")).plays, 2);
  assert.equal((await L.listeningStats(db, "zh")).shadowingSessions, 1);
  assert.equal((await L.listeningStats(db, "en")).shadowingSessions, 0);
});

test("dictation attempts: numbering, history, accuracy, retries and the most common missed words", async () => {
  const { db } = (await userDb()) as any;
  const a = (ord: number, accuracy: number, missing: string[], wrong: any[] = []) => ({ kind: "pack" as const, id: "p1", ord, lang: "en" as const, expected: "x", answer: "y", accuracy, missing, wrong, extra: [] });
  assert.equal(await L.saveAttempt(db, a(0, 50, ["with"]), T0), 1);
  assert.equal(await L.saveAttempt(db, a(0, 80, [], [{ expected: "with", answer: "wit" }]), T0), 2);
  assert.equal(await L.saveAttempt(db, a(1, 100, []), T0), 1);
  await L.saveAttempt(db, { ...a(0, 40, ["cat"]), id: "p2", lang: "zh" }, T0);
  const h = await L.attemptsFor(db, "pack", "p1", 0);
  assert.deepEqual(h.map((x) => [x.attemptNo, x.accuracy]), [[1, 50], [2, 80]]);
  assert.deepEqual(await L.commonErrors(db, "en"), [{ word: "with", count: 2 }]);
  const st = await L.listeningStats(db, "en");
  assert.equal(st.dictations, 3);
  assert.equal(st.dictationAccuracy, Math.round((50 + 80 + 100) / 3));
  assert.equal(st.dictationRetries, 1);
  assert.equal((await L.listeningStats(db, "zh")).dictations, 1);
});

test("recordings: metadata only, delete removes the file then the row, a failing delete keeps the row", async () => {
  const { db } = (await userDb()) as any;
  const id1 = await L.addRecording(db, { kind: "pack", id: "p1", ord: 0, lang: "en", fileName: "a.m4a", durationMs: 1200 }, T0);
  const id2 = await L.addRecording(db, { kind: "pack", id: "p1", ord: 1, lang: "en", fileName: "b.m4a", durationMs: 900 }, T0);
  assert.equal((await L.recordingsFor(db, "pack", "p1", 0)).length, 1);
  const removed: string[] = [];
  assert.equal(await L.deleteRecording(db, id1, (f) => removed.push(f)), true);
  assert.deepEqual(removed, ["a.m4a"]);
  assert.equal(await L.deleteRecording(db, id1, (f) => removed.push(f)), false);
  await assert.rejects(L.deleteRecording(db, id2, () => { throw new Error("busy"); }));
  assert.equal((await L.allRecordings(db)).length, 1, "row kept when the file could not be removed");
  assert.equal(await L.deleteAllRecordings(db, (f) => removed.push(f)), 1);
  assert.deepEqual(removed, ["a.m4a", "b.m4a"]);
  assert.equal((await L.listeningStats(db, "en")).recordings, 0);
});

test("audio preferences: defaults, validation of stored values, save and reload", async () => {
  assert.deepEqual(parseAudioPrefs({}), DEFAULT_AUDIO);
  assert.equal(parseAudioPrefs({ audio_rate: "9" }).rate, 1);
  assert.equal(parseAudioPrefs({ dictation_contractions: "x" }).contractions, "accept");
  const { db } = (await userDb()) as any;
  await saveAudioPrefs(db, { rate: 0.75, voiceZh: "zh-tw-voice", transcript: false, contractions: "strict", acceptSimplified: true });
  const p = await loadAudioPrefs(db);
  assert.deepEqual([p.rate, p.voice, p.transcript, p.contractions, p.acceptSimplified], [0.75, { en: null, zh: "zh-tw-voice" }, false, "strict", true]);
});

test("forgetListening removes progress, attempts and recordings (files first) for one text only", async () => {
  const { db } = (await userDb()) as any;
  await L.saveListeningPosition(db, "text", "t1", "en", 1, 3, T0);
  await L.saveListeningPosition(db, "text", "t2", "en", 1, 3, T0);
  await L.saveAttempt(db, { kind: "text", id: "t1", ord: 0, lang: "en", expected: "a", answer: "b", accuracy: 0, missing: ["a"], wrong: [], extra: [] }, T0);
  await L.addRecording(db, { kind: "text", id: "t1", ord: 0, lang: "en", fileName: "r1.m4a", durationMs: 900 }, T0);
  await L.addRecording(db, { kind: "text", id: "t2", ord: 0, lang: "en", fileName: "r2.m4a", durationMs: 900 }, T0);
  const removed: string[] = [];
  await L.forgetListening(db, "text", "t1", (f) => removed.push(f));
  assert.deepEqual(removed, ["r1.m4a"]);
  assert.equal((await L.attemptsFor(db, "text", "t1")).length, 0);
  assert.equal((await L.listeningMap(db, "en")).has("text:t1"), false);
  assert.equal((await L.listeningMap(db, "en")).has("text:t2"), true);
  assert.equal((await L.allRecordings(db)).length, 1);
});
