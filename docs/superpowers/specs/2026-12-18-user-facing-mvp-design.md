# User-facing MVP: UX design, screen structure and plan (APPROVED 2026-12-18)

> **Addendum 2026-12-19 (product direction).** This approved design remains the product requirements for the shell, decks, study, Home and Reader slices (S1–S6, built). The product is now defined as a complete offline-first English and Traditional Chinese learning application, not only a dictionary and flashcard app; new work follows `docs/roadmap/updated-roadmap.md`. Decision D3 (reader texts are user-supplied only) still holds until a licensed text source is approved. Level labels from curated content are shown as "Starter (curated)", never as official TOCFL/TBCL/TOEIC levels (`AGENTS.md`, `docs/DATA_CONTRACT.md`). No separate PRD file exists or was created; this spec plus the roadmap serve that role.


Status: approved by the user with D1=A, D2=yes, D3=yes (section 9). Implementation proceeds slice by slice (S1 first). Design lead: UI/UX Pro Max (`design-system` + `ux` + `react-native` searches); implementation constraints: Expo SDK 56, language-offline-runtime, language-learning-engine, language-sqlite-packs.

## 1. Why, and what changed in the roadmap
Phase 1 proved the data path (import, lookup, save) but has no study loop, so nothing brings the user back. The roadmap is re-ordered around one daily habit: **open, see today's goal, review cards, optionally read and look up words, close.** Phase 2 (study engine) is absorbed into this MVP, and shipped with the UI that uses it. Exam content (TOEIC/TOCFL practice), audio, Vietnamese glosses and desktop stay out.

## 2. Facts from the real pack that shape the design (measured today)
| Fact | Consequence |
|---|---|
| English: 9,757 headwords, CEFR-J level + POS only. **0 senses, 0 glosses, 0 sentences, 0 audio.** | An English card has no meaning on its back. Needs a decision (section 9, D1). |
| Chinese: 125,595 entries, English glosses (CC-CEDICT), pinyin; **no TOCFL/TBCL levels**, no sentences, no audio. | Chinese cards work. No level filter for Chinese. |
| No example sentences or audio anywhere. | No cloze, listening or dictation in the MVP. Reader texts come only from the user. |
| User DB has `saved_word`, `card`, `review_log`, `study_session` already; no decks, settings or texts. | One additive user-schema migration (v1 to v2), never touching existing rows. |

## 3. Design direction
Original, calm, "ink on paper": warm off-white and near-black surfaces, one teal primary, one vermilion accent (used like a seal: streak, "Again", marks). Content (the word) is the hero; chrome stays quiet. The generated search result (claymorphism, kids' fonts, landing-page pattern) was rejected: wrong audience (adult exam learners) and wrong product type.

Tokens (contrast computed, WCAG ratios):
| Token | Light | Dark |
|---|---|---|
| background | #F7F5F0 | #14130F |
| surface | #FFFFFF | #1F1D18 |
| text | #1C1B18 (15.8:1) | #ECE8DF (15.2:1) |
| text-muted | #5F5B52 (6.2:1) | #A19B8E (6.7:1) |
| primary | #1F5F5B (7.4:1 on white) | #6FC2BB (9.0:1 on bg) |
| accent | #B93A22 (5.2:1) | #F08A6F (7.6:1) |
Type: system fonts only (zero size, offline); 16 px body, 1.5 line height, Chinese headwords 32-44 px. Radius 12/16; 8 px spacing grid; touch targets 48 dp; motion 150-250 ms, reduced motion respected; theme = light / dark / system, stored locally; every state not colour-only (icon or text accompanies colour).

## 4. Navigation and screen structure
Bottom tabs (5): **Home, Search, Study, Read, Library**. Settings is a gear on Home. A language mode switch (English / 繁體中文) sits in the Home header and filters Study, Library, Read and goals; Search shows the current mode first with an "all" chip.

- **Onboarding (first launch only):** 1 Welcome and promise (offline, no account). 2 Choose language mode(s) and daily goal. 3 Dictionary setup: explain the 266 MiB file, pick the two files, progress, ~2 min verify, done. Skippable up to the file step; app is usable (empty states) until a pack is active. Resumes if killed.
- **Home:** goal ring (cards reviewed / goal), streak, "Review N due" primary action, quick actions (Read, Decks), a one-line "last saved word". Empty state if no pack or no cards.
- **Search / word detail:** existing lookup; detail gets Save-to-deck sheet, "my note" (edit), attribution.
- **Study:** deck picker (per language) then review screen: prompt, reveal, four ratings with next-interval previews (Again/Hard/Good/Easy), undo last, progress bar, end-of-session summary. Chinese front: 蘋果 + pinyin; back: gloss. Direction setting: recognition (word to meaning) in the MVP.
- **Read:** list of the user's texts (paste or import .txt, local only), reader screen with adjustable text size; tap a word: bottom sheet with reading, meanings, Save to deck. Saved words are visibly marked in the text.
- **Library:** Words (all saved, filter by status/deck/search), Decks (create, rename, delete with confirm, add/remove words; default deck "Saved"), Texts.
- **Settings:** Appearance (theme), Daily goal and new cards per day, Dictionary data (see below), About and licences.
  - **Dictionary data:** active pack name, version, size, sha prefix, import date; "Import a new version" (same verified flow as today; saved words and cards are never touched); "Remove dictionary" (confirm; user data kept; app returns to setup state); storage used.

## 5. Data and architecture (preserves the SQLite and ETL design)
- Content DB and ETL: unchanged. Content stays read-only; user DB separate.
- User schema v2 (additive migration, idempotent, backup-safe): `deck(id, language_code, name, created_at_utc)`, `deck_word(deck_id, saved_word_id)`, `setting(key, value)` (theme, goals, mode), `text_doc(id, language_code, title, body, created_at_utc)`, `saved_word.note` (user-written meaning). Streak and "today" are derived from `review_log` in local time; no new stats tables.
- Scheduler: the open-source **ts-fsrs** library (no hand-written FSRS formulas). Existing `card.state_json` and `review_log.previous/next_state_json` hold its state; `scheduler_version` records the library version. Default parameters; optimiser/personal weights are out of scope.
- Reader tap-to-lookup: English = word under the tap; Chinese = longest match (up to 6 chars) against headwords and forms at the tapped position, using the existing indexed lookups. No new segmentation library.

## 6. Prioritised MVP plan
Order = core loop first, riskiest last. Each slice ends with typecheck, unit tests, emulator evidence, and a status line (PASS / NOT RUN).
| # | Slice | Delivers | Risk |
|---|---|---|---|
| S1 | Shell | tokens + light/dark/system, 5-tab navigation, language mode, onboarding, Settings > Dictionary data | low |
| S2 | Library | migration v2, save to deck, decks CRUD, my note, words list | medium (migration) |
| S3 | Study | ts-fsrs, queue, review screen, undo, session log | medium (scheduler correctness) |
| S4 | Home | goal ring, streak, due count, daily goal settings | low |
| S5 | Reader | text import/paste, tap-to-lookup, save from sheet | highest (hit-testing Chinese characters in RN `Text`); a 1-day spike first |
| S6 | Polish and release | empty/error states, accessibility pass, emulator walk-through, APK | low |
Full review cycle only for S2 (migration) and S3 (scheduler); the rest gets the normal test-and-verify loop. No subagents unless you ask.

## 7. Verification (target)
Unit: migration v1 to v2 keeps data; FSRS state round-trip; goal/streak across midnight and timezone change; longest-match lookup. Emulator: onboarding in airplane mode, import, review 10 cards, kill app mid-review (no lost or doubled rating), theme switch, TalkBack NOT RUN unless a device is available.

## 8. Risks
1. English meanings do not exist in the data (D1).
2. Android picks CJK glyph variants by system locale: 蘋果 may render with Japanese or Simplified forms on a phone whose locale is not zh-TW. Check on the emulator and, if wrong, bundle a Noto Sans TC subset (size cost to measure first).
3. Reader hit-testing (S5 spike).
4. Import still takes ~2 min (backlog item; onboarding must make that bearable, not hide it).
5. Scope: this is 6 slices; S5 is the first to cut if time is tight.

## 9. Decisions requested
- **D1 (English meanings):** (A, recommended) MVP ships English with word + CEFR level + POS on the front and a user-written note as the answer; separately, a data task adds English definitions (candidate source Kaikki/Wiktextract, needs your approval before any download). (B) Hide English study until definitions exist.
- **D2:** approve adding the `ts-fsrs` npm package (network download of one small package, no runtime network).
- **D3:** reader content is user-supplied only (paste / .txt); no bundled texts (I will not invent "authentic" passages).

## 10. Out of scope (unchanged)
Cloud, accounts, telemetry, paid APIs, audio/TTS, Vietnamese glosses, exam practice, desktop, FSRS optimiser, backup/export (backlog), widgets/notifications.
