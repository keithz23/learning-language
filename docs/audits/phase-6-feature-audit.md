# Phase 6.1 — Feature gap audit

Date: 2026-12-19. Repository HEAD: `73b6c5f` (pushed). Method: read the repo docs, the schema, the real bundled pack (queried read-only with SQLite), the raw source files, and the app source. Status labels follow the request: COMPLETE, PARTIAL, UI_ONLY, PLACEHOLDER, NOT_IMPLEMENTED, BLOCKED.

**Naming note.** The repository has no "Phase 6". It has MASTER_PROMPT phases 0–5 (Phase 0 data, 1 Android lookup, 2 learning engine, 3 listening/reading, 4 Taiwan Mandarin/TOEIC, 5 desktop), plus the approved user-facing MVP, which was built as slices S1–S6. "Phase 6" in the request is read here as the state after S6. Slice S6 itself (polish) is only partly done.

**Evidence rule.** A feature is COMPLETE only if I could point at code that implements it *and* a test or an emulator run recorded in `docs/STATUS.md`. Emulator-only evidence is stated as such; nothing has run on a physical phone.

## 1. What the learner actually gets on a fresh install

1. Setup screen (dictionary copied from the APK), onboarding (language, daily goal), Home.
2. Home: "No cards yet". Library: "No decks yet". Study: "No cards yet". Read: "No texts yet". Search: empty list until a query is typed.
3. The only way to get content is to already know a word and type it. There is no learner-visible educational content: no lists, no lessons, no topics, no texts, no audio. This is the gap the request describes, and it is confirmed.

Correction to one statement in the request: a Reader *does* exist (paste your own text, tap a word, look it up, save it). What is missing is any text to read without pasting one.

## 2. Dictionary data versus educational content (verified in the real pack)

Queried `processed/phase0-real-device/20261218/content.sqlite` (the pack bundled in the APK).

| Fact | Value |
|---|---|
| English lexemes | 9,757 headwords, all from CEFR-J / Octanove. 9,853 level rows: A1 1,164 · A2 1,411 · B1 2,446 · B2 2,778 · C1 1,064 · C2 990 |
| English lexemes with any definition or gloss | **0** |
| English pronunciation rows | **0** |
| English POS | noun 4,846 · adjective 2,016 · verb 1,758 · adverb 818 · pronoun 83 · preposition 80 · others small. 149 multi-word headwords, 1,034 spellings that occur under more than one POS |
| English topic / category field | **not in the device pack, but present in the raw CEFR-J file** (`CoreInventory 1`, `CoreInventory 2`, `Threshold`; 2,157 tagged rows). Corrected: the first version of this audit said none |
| Chinese lexemes | 125,595 CC-CEDICT entries with English glosses (199,606) and pinyin (marked and numbered) |
| Chinese level assignments (TOCFL / TBCL / HSK) | **0** |
| Chinese entries that are surnames / variants / abbreviation or cross-references (by gloss prefix; approximate) | 760 / 3,568 / 4,789 — a raw browse of the dictionary is noisy |
| Vietnamese glosses, example sentences, translations, audio, grammar points | **0 rows** in every case (tables exist, are empty) |
| Tatoeba, TBCL, Kaikki, Common Voice, LibriSpeech, MOEDict | listed in `docs/SOURCES.json` as candidates; **none downloaded** |

Consequences that bind the next phase:
- English has a verified **level** axis (CEFR A1–C2) and a verified **part of speech** axis. It has **no meanings**, so an English card has nothing authoritative to show on the back (decision D1=A: the learner writes their own note).
- Chinese has verified **meanings and pinyin** but **no level axis**. A "TOCFL-oriented" path cannot be built from the bundled data. It is BLOCKED until a TBCL/TOCFL list is imported.
- **Topics (corrected 2026-12-19, see `phase-6-2-dataset-research.md`):** the first version of this audit said no topic data exists. That was wrong. Raw CEFR-J carries thematic tags on 2,157 of 7,799 rows (almost all nouns, A1–B2 only); they are in the full pack's `raw_metadata_json` but not in the device pack. Chinese has no topic data. Topic browsing for English is therefore possible only for those tagged nouns and only after a reviewed mapping; it is not available for Chinese.

## 3. Dataset readiness and licensing

| Source | In pack | Contents | License as recorded in the pack | Readiness |
|---|---|---|---|---|
| CEFR-J Wordlist 1.5 | yes | 7,799 words, A1–B2 | "free for research and commercial use with citation; copyright Tono Laboratory, TUFS" (from its README) | Ready for level browsing. Citation is shown per word in Sources; there is no app-wide credits screen. |
| Octanove C1/C2 1.0 | yes | 2,054 words (44 rows quarantined: 43 conflicting-level duplicates, 1 empty POS) | CC BY-SA 4.0 | Ready. The 43 quarantined words have no level policy yet. |
| CC-CEDICT 2026-12-17 | yes | 125,595 entries | CC BY-SA 4.0 | Ready as a dictionary. Not a curriculum. |
| TBCL (Taiwan) | no | would give vocabulary/grammar by level | All rights reserved (NAER footer, read 2026-12-19); the earlier "CC BY" note in SOURCES.json was unsupported and is corrected | BLOCKED: no verified redistribution right; see `docs/evidence/source-license-evidence-2026-12-19.md` |
| Tatoeba | no | sentences with translations, per-record license | CC BY 2.0 FR or CC0 per record; audio license per recording | BLOCKED: needs approval and an ETL adapter. Sentences are not graded by level. |
| Kaikki / Wiktionary | no | definitions, IPA, categories | CC BY-SA / GFDL, to verify | BLOCKED: needs approval. Would supply English definitions and possibly topic categories (not verified). |
| Common Voice / LibriSpeech | no | speech audio | per release | BLOCKED, and large; not suitable to bundle. |

Licensing issues to resolve before any public release (none block local use):
1. **ShareAlike.** CC-CEDICT and Octanove are CC BY-SA 4.0. Distributing an APK that contains a derived database is a redistribution of an adaptation. The attribution and share-alike obligations need a deliberate decision (documented credits screen, the pack's own license stated as BY-SA). Not legal advice; needs a human decision.
2. **No in-app credits screen.** Attribution exists only on each word's Sources section and in one sentence in Settings that mentions CC-CEDICT and "CEFR-J" without naming Octanove or the license of CEFR-J.
3. **"CEFR-J" level source label.** C1/C2 come from a different list (Octanove) under a different license; the UI labels both as CEFR but the scale label in the data differs (`CEFR-J` vs `CEFR-J-Octanove`). Honest provenance should stay visible.

## 4. Feature status, Phases 0–6

Evidence column cites the check I relied on. "Device" means the Android emulator; no physical device has been used.

| # | Feature | Status | Evidence / what is missing |
|---|---|---|---|
| **Phase 0 / 0.1 data** | | | |
| 1 | Immutable raw sources, provenance, hashes | COMPLETE | `raw/` read-only, SHA-256 list, 198→323 Python tests pass (STATUS) |
| 2 | Versioned content pack + manifest, safe activation, rollback | COMPLETE | Python tests; pack validates |
| 3 | CEFR-J, Octanove, CC-CEDICT adapters | COMPLETE | counts reconcile (input = imported + rejected + collapsed) |
| 4 | Device profile pack (−21.5%) | COMPLETE | tests + benchmark JSON |
| 5 | TBCL, Tatoeba, Kaikki, Vietnamese, audio, grammar adapters | NOT_IMPLEMENTED | no adapter, no data; tables exist and are empty |
| 6 | Quarantined Octanove rows (43) level policy | BLOCKED | decision pending |
| **Phase 1 lookup** | | | |
| 7 | Offline import of a pack, integrity check, interrupted-import recovery | COMPLETE | emulator evidence |
| 8 | Bundled pack with first-launch setup and progress | COMPLETE (emulator) | 4/4 fresh installs; the retry for an unreadable file size is a workaround whose cause is unknown |
| 9 | Search: English, Traditional, Simplified, numbered pinyin | COMPLETE (emulator) | needs a typed query; Chinese IME typing NOT RUN |
| 10 | Word detail: readings, glosses, level, sources | PARTIAL | English word shows level and POS but no meaning, no pronunciation, no examples |
| 11 | Save word, content/user DB separation, survives restart and reinstall | COMPLETE (emulator) | update-over-existing-data after S6 NOT RUN |
| **Phase 2 learning engine** | | | |
| 12 | FSRS scheduling (ts-fsrs, deterministic, injected clock) | COMPLETE | 13 card tests plus mutation check; emulator review loop |
| 13 | Atomic idempotent rating, undo, session log | COMPLETE | unit tests; kill-mid-rating on device NOT RUN |
| 14 | Per-language queues, daily new limit | COMPLETE | tests |
| 15 | Decks, notes, Library | COMPLETE (emulator) | Library search/filter by deck or status NOT BUILT |
| 16 | English card content | PARTIAL | front is word/level/POS; back is only the learner's own note. With no note the card says "no meaning yet" |
| 17 | Backup / export of user data | NOT_IMPLEMENTED | |
| 18 | Parameter optimisation / adaptive scheduling | NOT_IMPLEMENTED | default FSRS parameters only |
| **Phase 3 listening / reading / immersion** | | | |
| 19 | Reader: paste text, tap-to-lookup, save | PARTIAL | works on emulator for Chinese; English on device NOT RUN; no bundled texts; no `.txt` import (the document-picker dependency is already installed, so this needs no new dependency) |
| 20 | Chinese segmentation | PARTIAL | greedy longest match against dictionary keys; no frequency or ambiguity handling |
| 21 | Listening, audio playback, text-to-speech | NOT_IMPLEMENTED | no audio table rows, no audio/TTS dependency, no permission |
| 22 | Pronunciation (English IPA / audio) | NOT_IMPLEMENTED | 0 English pronunciation rows |
| 23 | Chinese pronunciation display (pinyin) | COMPLETE | marked and numbered pinyin shown. Taiwan-specific readings are not verified |
| 24 | Dictation, shadowing, recording | NOT_IMPLEMENTED | |
| 25 | Transcripts, sentence bank, immersion library | NOT_IMPLEMENTED | `sentence` tables empty |
| **Phase 4 exam / Taiwan** | | | |
| 26 | TBCL / TOCFL levels | BLOCKED | no data |
| 27 | TOEIC practice, TOEIC word lists | NOT_IMPLEMENTED | CEFR is not TOEIC; no TOEIC-tagged content or provenance exists |
| 28 | Handwriting | NOT_IMPLEMENTED | |
| 29 | Grammar points and exercises | NOT_IMPLEMENTED | `grammar_point` empty, no exercise engine |
| **Phase 5 / extras** | | | |
| 30 | Desktop, sync, optional AI | NOT_IMPLEMENTED | out of scope by design |
| **Slices S1–S6 product shell** | | | |
| 31 | Tabs, theme, Settings, onboarding (language + daily goal) | COMPLETE (emulator) | onboarding does **not** ask for a level |
| 32 | Home dashboard: goal progress, streak, review shortcut | COMPLETE (emulator) | with no saved words Home has nothing else to show |
| 33 | Content discovery / browsing without a query | NOT_IMPLEMENTED | Search is query-only; no list screen of any kind |
| 34 | Structured vocabulary learning (a path, lessons, a "start learning" session) | NOT_IMPLEMENTED | the only route to a card is search → save |
| 35 | Daily learning plan (new words chosen for you) | NOT_IMPLEMENTED | daily goal is a review count only |
| 36 | First-launch / empty-state experience | PLACEHOLDER | empty states are accurate text but offer no action that produces content |
| 37 | Accessibility (TalkBack, large fonts, reduce motion), physical device | NOT RUN | |
| 38 | Credits / licenses screen | NOT_IMPLEMENTED | see section 3 |
| 39 | Play Store size limit | BLOCKED for store release | 176 MB APK; sideloading unaffected |

Counts (39 rows): COMPLETE 15 (app features verified on the emulator only), PARTIAL 4, PLACEHOLDER 1, NOT_IMPLEMENTED 15, BLOCKED 3, NOT RUN 1. No feature is UI_ONLY: there are no screens that look finished but do nothing.

## 5. Feature gap matrix (requirement from the request → status → what stands in the way)

| Required capability | Status | Verified data available? | Blocker |
|---|---|---|---|
| Select English or Traditional Chinese | COMPLETE | n/a | — |
| Select current level | NOT_IMPLEMENTED | English: yes (CEFR). Chinese: **no** | Chinese needs TBCL |
| Select daily goal | COMPLETE (as review count) | n/a | "new words per day" is a separate Settings value, not asked in onboarding |
| Browse vocabulary without a query | NOT_IMPLEMENTED | English: yes (level × POS). Chinese: unleveled dictionary only | Chinese browse needs a filter policy for surnames/variants |
| Explore by topic | NOT_IMPLEMENTED | English: CEFR-J tags on 2,157 rows (nouns, A1–B2), unreviewed. Chinese: none | English needs a reviewed mapping (Phase 6.2 slices A and C); Chinese BLOCKED |
| Explore by level | NOT_IMPLEMENTED | English yes; Chinese no | as above |
| Start a guided vocabulary session now | NOT_IMPLEMENTED | English yes (no meanings); Chinese partial | see risks |
| Save words and review via FSRS | COMPLETE | n/a | — |
| Meaningful Home with zero saved words | PLACEHOLDER | English levels, today's suggested set | design + browse service |
| Reading without pasting | NOT_IMPLEMENTED | **no texts** (Tatoeba not imported) | needs approved source; user-supplied texts are the only current option |
| Listening / pronunciation | NOT_IMPLEMENTED | none | needs audio source or OS text-to-speech decision |

## 6. Findings that change priorities

1. The biggest gap is not code, it is content: English has levels but no meanings; Chinese has meanings but no levels. The next phase must be designed around what each language actually has, or it will either show empty cards or invent data.
2. English "learning" today means recognising a word and writing your own note. That is weak as a learning product until a definition source (Kaikki or user-owned data) is approved.
3. Existing architecture is sound for the next phase: `content.sqlite` already has indexed `level_assignment`; FSRS cards are created from saved words; no schema change to `user.sqlite` is needed for browsing. A content-pack version bump is only needed once new sources are added.
4. The backlog item ".txt import needs expo-document-picker" is out of date: the dependency is already in `package.json` (used for pack import).
5. Not run anywhere: a physical device, TalkBack, update-over-existing-data after S6, older-to-newer bundled pack swap, low-storage first launch.
