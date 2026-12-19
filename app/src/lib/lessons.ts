// Finishing a guided lesson: saved words + cards in the existing deck/FSRS path, a lesson record, "continue" state.
// No new tables: saved_word/deck_word/card are the same ones the dictionary uses, so a word can never get two cards
// (saved_word is UNIQUE per language+ref; ensureCards only creates a card where none exists).
import type { SQLiteDatabase } from "expo-sqlite";
import { getDetail } from "./contentDb.ts";
import { ensureCards } from "./cards.ts";
import { ensureDefaultDeck, setDeckMembership } from "./decks.ts";
import { isSaved, saveWord } from "./saved.ts";
import { uuid4 } from "./logic.ts";
import type { Lang } from "./learn.ts";

export type LessonResult = { added: number; alreadySaved: number; unavailable: number; cardsCreated: number; sessionId: string };

/** Add the chosen words to the default deck and create their cards. Atomic: all or nothing. */
export async function completeLesson(content: SQLiteDatabase, user: SQLiteDatabase, o: { lang: Lang; keep: string[]; packId: string; startedAt: Date; now: Date }): Promise<LessonResult> {
  const sessionId = uuid4();
  let added = 0, alreadySaved = 0, unavailable = 0, cardsCreated = 0;
  await user.execAsync("BEGIN IMMEDIATE");
  try {
    const deck = await ensureDefaultDeck(user, o.lang);
    for (const id of [...new Set(o.keep)]) {
      const d = await getDetail(content, id);
      if (!d || d.lang !== o.lang) { unavailable++; continue; }
      if (await isSaved(user, o.lang, id)) alreadySaved++; else added++;
      const savedId = await saveWord(user, d, o.packId);
      await setDeckMembership(user, deck, savedId, true);
    }
    cardsCreated = await ensureCards(user, o.lang, deck, o.now);
    await user.runAsync("INSERT INTO study_session(id, language_code, activity, started_at_utc, duration_seconds) VALUES (?,?,?,?,?)",
      [sessionId, o.lang, "lesson", o.startedAt.toISOString(), Math.max(0, Math.round((o.now.getTime() - o.startedAt.getTime()) / 1000))]);
    await user.execAsync("COMMIT");
  } catch (e) {
    await user.execAsync("ROLLBACK");
    throw e;
  }
  return { added, alreadySaved, unavailable, cardsCreated, sessionId };
}

export async function lessonsCompleted(user: SQLiteDatabase, lang: Lang): Promise<number> {
  const r = await user.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM study_session WHERE language_code = ? AND activity = 'lesson'", [lang]);
  return r?.n ?? 0;
}

/** "Continue learning": the last lesson source the learner finished, per language. Stored as a setting; ignored if malformed. */
export type LastLesson = { kind: "level"; level: string } | { kind: "picks" };
const key = (lang: Lang) => `last_lesson_${lang}`;
export async function setLastLesson(user: SQLiteDatabase, lang: Lang, v: LastLesson): Promise<void> {
  await user.runAsync("INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key(lang), JSON.stringify(v)]);
}
export async function getLastLesson(user: SQLiteDatabase, lang: Lang): Promise<LastLesson | null> {
  const r = await user.getFirstAsync<{ value: string }>("SELECT value FROM setting WHERE key = ?", [key(lang)]);
  if (!r) return null;
  try {
    const o = JSON.parse(r.value);
    if (o?.kind === "level" && ["A1", "A2", "B1", "B2", "C1", "C2"].includes(o.level)) return { kind: "level", level: o.level };
    if (o?.kind === "picks") return { kind: "picks" };
  } catch { /* malformed: ignore */ }
  return null;
}
