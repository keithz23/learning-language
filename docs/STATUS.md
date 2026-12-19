# Status

**Phase 0 (`ad7bb7b`), Phase 0.1 (`d7890e3`), Phase 1 Android MVP (`3d776c1`) and the user-facing MVP slices S1–S5 plus the bundled dictionary with first-launch setup (`f347bb2`, `73b6c5f`; pushed to `origin/main`) are done and verified on an emulator only. Current checkpoint: Phase 6.1/6.2 planning (audit, dataset research, license evidence, learning-content plan); documents are uncommitted and nothing is implemented.** See "Phase 6.1/6.2 checkpoint" below. Not started: desktop app, TBCL/TOCFL (restricted), Tatoeba, Kaikki, audio, grammar, learning pack.

## Phase 6.1/6.2 checkpoint (2026-12-19, planning only; documents uncommitted)

| Item | Status |
|---|---|
| Feature audit, 39 features Phases 0–6 | Written: `docs/audits/phase-6-feature-audit.md` (15 COMPLETE on emulator, 4 PARTIAL, 1 PLACEHOLDER, 15 NOT_IMPLEMENTED, 3 BLOCKED, 1 NOT RUN). Corrected once: English topic tags exist in raw CEFR-J |
| Dataset research (licenses, coverage, gaps) | Written: `docs/audits/phase-6-2-dataset-research.md`; license readings in `docs/evidence/source-license-evidence-2026-12-19.md`; `docs/SOURCES.json` updated with status and evidence |
| Phase 6.2 plan (architecture, schema, pipeline, curriculum, slices, acceptance) | Written, **awaiting approval**: `docs/plans/phase-6-2-data-foundation-plan.md` |
| Roadmap | Revised: `docs/roadmap/updated-roadmap.md` |
| Phase 7 plan | `docs/plans/next-phase-implementation.md` is superseded in sequence; re-scope after 6.2 slices A–C |
| Downloads, schema changes, app changes, commits | none made |

Facts that constrain every later phase (measured or read, not assumed):
- Bundled pack: English 9,757 headwords with CEFR levels, **0 definitions, 0 pronunciations**; Chinese 125,595 CC-CEDICT entries with pinyin and English glosses, **0 levels, 0 zhuyin**; sentences, audio, grammar, Vietnamese: 0 rows.
- English topic candidates exist in raw CEFR-J (`CoreInventory 1/2`, `Threshold`): 2,157 of 7,799 rows (nouns, A1–B2), label variants and stray values present; kept in the full pack's `raw_metadata_json`, NULL in the device pack.
- TBCL (NAER) and the TOCFL word lists: "all rights reserved", no open license read; ivankra/tocfl has no license. Not bundled. MOE dictionaries: CC BY-ND 3.0 TW, verbatim only. Open English WordNet: CC BY 4.0. Tatoeba: per-sentence CC BY 2.0 FR/CC0, author attribution. Kaikki: no license stated on its pages.
- Unverified: TBCL file list/columns, TOCFL list terms, Kaikki license and vi translations, download sizes for OEWN/Tatoeba/MOE, CEFR-J 1.6 delta.

Approval checkpoint (this document set): Phase 6.2 **slices A, B and C are ready for approval**: no download, no production schema change, no app change. The rest of Phase 6.2 (slices D–I) is **not** ready: each needs a download approval or the Chinese level decision.

## Phase 6.2 slice A — topic recovery from raw CEFR-J (2026-12-19, implemented, uncommitted)

No download, no pack or schema change, no app change. Adds `etl/topics.py`, the `topics` subcommand in `etl/cli.py`, `taxonomy/topic_map.csv` (label → topic slug with rule ids), `taxonomy/starter_themes.csv`, `tests/test_topics.py`, `tests/fixtures/fixture-cefrj_topics.csv` (synthetic), and generated candidates in `curriculum/en/_candidates/*.csv`.

| Check | Result | Evidence |
|---|---|---|
| `python3 -m etl.cli topics --pack processed/phase0-real-device/20261218` | PASS (exit 0) | 2,157 of 7,799 rows tagged; 3,545 tag occurrences = 3,522 mapped + 17 non-topic (Collocation 12, Idiomatic expressions 5) + 3 stray ("darling" ×2, "重複？") + 3 unmapped (singletons: "Adjectives: personality, description, feelings", "Dimensions", "Hobbies and lifestyles"); reconciles |
| Candidate ids resolve in the bundled device pack | PASS: 2,157 / 2,157, 0 unresolved | ids computed with the loader's own `en_identity_key` + `stable_id` |
| Candidates per theme (A1 / A2 / B1 / B2) | family 29/6/11/7 · food-drinks 56/41/34/39 · work 27/32/98/82 · education 26/43/98/59 · transportation 14/3/16/7 · shopping 95/91/102/58 · daily-routines 9/3/13/4 · greetings 0 | equal to the independent count made during the audit |
| Tagged rows by level / POS | A1 480 · A2 469 · B1 658 · B2 550 / noun 2,150 · verb 4 · adjective 3 | `staging/cefr-j/1.5/topics.report.json` |
| `python3 -m unittest tests.test_topics` | PASS, 25 tests (real-data and real-pack gates included) | variants, multi-tag, slash headword, same lemma different POS, collapsed duplicate union, conflicting duplicates quarantined, stray/non-topic/unmapped never mapped, determinism, raw immutability, refuses output under raw, hash mismatch fails |
| Mutation check (3 deliberate breaks: case-sensitive labels, ignore collapsed rows, drop map validation) | all 3 CAUGHT | |
| Full suite `python3 -m unittest discover -s tests -t .` | PASS, 348 tests (323 + 25), 217 s | |
| raw/ unchanged | PASS | `verify_raw` before and after each run |

Limits: tags are nouns only, A1–B2 only, two frameworks mixed; candidates are `mapped` evidence, not `reviewed`; three singleton labels are deliberately left unmapped (no guessing). Nothing here is visible in the app yet.

## Phase 6.2 slice B — learning pack schema, builder, validator (2026-12-19, implemented, uncommitted)

No dictionary pack, `user.sqlite`, `content.sql`, `user.sql` or `app/` change. Adds `data/schema/learning.sql` (schema v1: `lp_meta`, `source_release` with a `redistributable` flag, `source_record`, `topic`, `topic_member`, `lesson`, `lesson_item`), `etl/learning.py` (spec → database → pack directory with manifest, `validate_learning_pack`, `topic_spec_parts`), CLI commands `build-learning` and `validate-learning`, `tests/test_learning_pack.py`. No learning pack is bundled or shipped; the real-data test builds a throwaway pack in a temp directory.

| Check | Result | Evidence |
|---|---|---|
| `python3 -m unittest tests.test_learning_pack` | PASS, 44 tests (also clean under `-W error::ResourceWarning`) | happy path, redirected ref, rebuild logical equality, user.sqlite bytes unchanged, dictionary `validate_pack` refuses a learning pack, 17 spec-rule cases, 13 forged-pack cases, CLI exit codes |
| Real-data gate | PASS: members built from the real CEFR-J tags (34 topics, 2,146 lexemes with a topic) validate against the bundled device pack with 0 unresolved refs; throwaway pack, nothing written to `processed/` | the other 11 of 2,157 tagged lexemes only carry non-topic/stray/unmapped labels and get no member |
| Mutation check on the validator (10 deliberate breaks: inferred check, redistributable-vs-source, schema compare, unresolved refs, official-scale rule, hash, meta-vs-manifest, curated label, item order, require_real) | all 10 CAUGHT (3 survived the first round; tests added for them and re-run) | |
| Full Python suite | PASS, 392 tests (348 + 44), 229 s | |
| App `npm test` / `tsc --noEmit` | PASS 63 tests / clean; `git status` shows no change under `app/` | no regression possible from this slice, verified anyway |

What the validator enforces: manifest keys and types, `packKind=learning`, exactly one artifact `learning.sqlite` (hash, size, path containment, no symlink, no extra files), SQLite `integrity_check` and `foreign_key_check`, a schema identical to `learning.sql` (a forged CHECK change is refused), `lp_meta` equal to the manifest, source releases equal to the manifest, license and attribution present, `inferred` evidence refused in a shippable pack, `generated` impossible, mapped needs a rule and source, reviewed needs reviewer and ISO date, a redistributable pack may not list a non-redistributable source, level scales: only `starter-curated` (with label "Starter (curated)") or a scale that equals a source release in the pack, so a TOCFL/TBCL/TOEIC label without a matching source is refused; lesson items contiguous, every lexeme ref resolves in the dictionary pack (directly or through `content_redirect`), sense and sentence refs belong to the declared lexeme, the dictionary pack id and minimum version match.

Limits: only the schema, builder and validator exist; the app cannot install or read a learning pack yet (Phase 7 must generalise the installer by pack kind); lesson content arrives with slice C and later; unresolved refs fail the build (the future runtime must skip them instead of showing them broken).

## Phase 6.2 slice C — English starter lists for human review (2026-12-19, implemented, uncommitted)

Adds `etl/curriculum.py`, the CLI command `curriculum` (`--generate`, validate, summarize), `tests/test_curriculum.py`, and `curriculum/en/<theme>.csv` for the 8 starter themes. **Nothing is reviewed.** Every row is `pending`; I did not mark anything keep/drop on anyone's behalf. Rows hold only the headword, POS, CEFR-J level, the source tag fields and labels, flags and the human columns (decision, reviewer, reviewed_on, note). There is no meaning, translation or example column and the validator refuses extra columns. The header of each file states the criteria and the label "Starter (curated)" (scale `starter-curated`).

| Theme | Starter rows (A1+A2) | A1 | A2 | Reviewed |
|---|---|---|---|---|
| shopping | 186 | 95 | 91 | 0 |
| food-drinks | 97 | 56 | 41 | 0 |
| education | 69 | 26 | 43 | 0 |
| work | 59 | 27 | 32 | 0 |
| family | 35 | 29 | 6 | 0 |
| transportation | 17 | 14 | 3 | 0 |
| daily-routines | 12 | 9 | 3 | 0 |
| greetings | 0 | 0 | 0 | 0 (no source tag exists) |

Totals 475 rows (the counts equal slice A's A1/A2 candidates; a test asserts it). All 8 themes are reported THIN (fewer than 20 reviewed `keep` rows) until a person reviews them.

| Check | Result |
|---|---|
| `python3 -m unittest tests.test_curriculum` | PASS, 23 tests (clean under `-W error::ResourceWarning`): generate, preserve decisions across reruns, stale handling, validator rules, summary, CLI exit codes, real-file gates |
| Mutation check (13 deliberate validator/generator breaks) | all 13 CAUGHT |
| Real files | every theme file validates; all 475 keys resolve in the bundled device pack (0 unresolved) |
| Full Python suite | PASS, 415 tests (392 + 23), 237 s |
| App `npm test` / `tsc --noEmit` | PASS 63 / clean; `app/` untouched |
| Bundled dictionary pack | hash still equals its manifest (278,908,928 B); `raw/` verified unchanged by the `topics` run; no download |

Limits: lists are only as good as the review; candidate quality is limited by loose CEFR-J tags and nouns-only coverage; no B1/B2 in starter files (they stay in `_candidates/`); English items still have no meaning until definitions are enriched; no Chinese list (needs a permitted basis, decision 3 of the plan).

## Evidence (2026-12-18, Mac, Python 3.14, stdlib only)

| Check | Result | Command / evidence |
|---|---|---|
| Full test suite | PASS — 198 tests, 0 skipped, 104 s | `python3 -m unittest discover -s tests -t . -v` (includes real-data tests; raw/ present) |
| Fixture pack build | PASS (exit 0) | `python3 -m etl.cli build --pack fixture` → `processed/phase0-fixture/20261218` |
| Real-input pack build | PASS (exit 0, ~16 s) | `python3 -m etl.cli build --pack real` → `processed/phase0-real/20261218` |
| `validate_pack` both packs | PASS | hashes, sizes, schema 2, integrity_check `ok`, foreign_key_check empty |
| raw/ immutability | PASS | 7 files, SHA-256 identical before/after (suite + both builds) |
| Rerun logical equality | PASS | fixture and real, tests `*_twice_logically_equal` |
| IDs independent of release/gloss/level | PASS | `test_ids_independent_of_release_version_and_sha`, `test_ids_stable_when_gloss_changes` |
| User data survives pack replacement | PASS (fixture packs) | `tests/test_user_data.py`: user.sqlite bytes+dump unchanged; removed ref → unavailable (snapshot kept); redirected ref → new id |
| Tampered/traversal/symlink/unlisted-file/oversized pack rejected; same id+version with different content refused | PASS | `tests/test_pack_build.py`, `tests/test_activation.py`, adversarial review probes |
| Failed activation keeps previous pack; rollback | PASS | `tests/test_activation.py` |
| Android / device / airplane-mode | see Phase 1 section | emulator only |
| Hant/Hans and reading correctness on real data | PASS (spot checks) | 行 → 3 lexemes (hang2/heng2/xing2); 執著 → two entries, Hant+Hans forms; 0 lexemes without a Hant form; 0 locale `zh-Hant-TW` |
| Vietnamese | none in real pack | 0 `vi` glosses real; fixture pack has 3 `[SYNTHETIC]` glosses (quality `synthetic`) |

## Counts (real inputs; input = imported + rejected + collapsed)

| Source | Input | Imported | Rejected | Collapsed |
|---|---|---|---|---|
| CEFR-J 1.5 (imported rows: A1 1164, A2 1411, B1 2446, B2 2778) | 7,799 | 7,799 | 0 | 0 |
| Octanove C1/C2 1.0 (imported rows: C1 1064, C2 990) | 2,136 | 2,054 | 44 (43 differing-CEFR duplicates, 1 empty POS) | 38 |
| CC-CEDICT 2026-12-17 (header entries 125,595) | 125,595 | 125,595 | 0 | 0 |

Real pack tables (rebuilt after the final fix wave): lexeme 135,352 (zh 125,595; en 9,757), form 213,707, sense = gloss 199,606 (quality `source`), pronunciation 251,190, level_assignment 9,853, source_record 135,448, source_release 3; sentence/audio/grammar/redirect 0. Fixture pack: 196 KB, flagged `fixture=true`. 96 English lexemes carry two level rows, one per scale (CEFR-J + Octanove overlap); 0 lexemes have two levels on one scale; `March`/`march` are separate lexemes. Real pack 355,295,232 bytes. Staging reports: `staging/<slug>/<version>/{parsed,quarantine}.jsonl, report.json` (44 MB).

## Phase 0.1 — Light device profile (implemented, reviewed; uncommitted, awaiting your sign-off)

Derived from the verified full pack, same tables/columns/ids; omitted fields and indexes are listed in `docs/superpowers/specs/2026-12-18-phase0_1-device-profile-design.md` and `docs/DECISIONS.md`.

| Check | Result | Command / evidence |
|---|---|---|
| Full test suite | PASS — 323 tests, 0 skipped, 210 s | `python3 -m unittest discover -s tests -t . -v` (incl. 9 real-data device gates, 83 s; `NOT RUN: processed/phase0-real missing` when absent) |
| Derive real device pack | PASS (exit 0, 23 s) | `python3 -m etl.cli derive-device --source processed/phase0-real/20261218` → `processed/phase0-real-device/20261218` |
| Derive fixture device pack | PASS (exit 0) | same command on `processed/phase0-fixture/20261218`. Fixture device pack is 188,416 B vs 196,608 B (−4.2%); fixture sizes say nothing about real content |
| Full pack, fixture pack, raw/ unchanged | PASS | sha256 of full `content.sqlite`/`manifest.json`, fixture `content.sqlite`, and all raw/ files identical before/after |
| Row-for-row equivalence | PASS | per-table digests equal over kept columns; literal counts (lexeme 135,352; form 213,707; sense/gloss 199,606; pronunciation 251,190; level_assignment 9,853; source_record 135,448; source_release 3); id sets equal; audit columns NULL in device |
| Lookup quality | PASS | `golden(full) == golden(device)` for two seeded samples (300 headwords/forms/lexemes/senses, 50 pinyin); no table SCAN on any of 8 query classes |
| User compatibility | PASS (resolve_ref, activation) | saved refs resolve to same lemma against the device pack; user.sqlite untouched |
| `validate_pack` device rules | PASS | exact device schema (indexes by definition, tables, table_info, schema_meta keys), audit text NULL, profile/derivedFrom/fixture cross-checks; forged-pack probes refused |
| Android/device timing | NOT RUN | no app/emulator run yet (Phase 1) |

Size (real pack): full 355,295,232 B (338.8 MiB) → device 278,908,928 B (266.0 MiB), **−21.5%** (gate ≥15%); 0 free pages. The design estimated 265–285 MiB (before VACUUM).

Lookup latency, Mac, warm cache, fresh read-only connection per query (evidence: `docs/evidence/device-profile-baseline.json` and `-after.json`; n=300, pinyin n=50):

| Query class | Full p95 (plan) | Device p95 (plan) |
|---|---|---|
| senses of a lexeme | 10.0 ms (SCAN sense) | 0.076 ms (index `sense_by_lexeme`) |
| pinyin exact search | 15.5 ms (SCAN pronunciation) | 0.078 ms (index `pronunciation_by_value`) |
| headword, form, forms/glosses/pronunciations/levels of a lexeme | 0.064–0.070 ms | 0.076–0.077 ms |

Every query class is within the gate (device p95 ≤ max(1.25 × full p95, 1 ms)) and no plan scans a table. Fresh-connection open cost 0.113 → 0.134 ms (n=300; pinyin n=50). The final review found that `ANALYZE` on this SQLite (STAT4 build) also creates `sqlite_stat4`, which made fresh connections ~0.18 ms slower and made pack contents depend on the build machine; the derive now drops `sqlite_stat4` and keeps `sqlite_stat1` (19 rows). The derive then runs `VACUUM` (about 2 s) so the file has no free pages and does not depend on whether the build machine's SQLite has STAT4 (same-SQLite-build derives are byte-identical; the file header records the SQLite version, so hashes can differ across SQLite builds). Cache was warm; cold-start and Android numbers are NOT RUN.

## Phase 1 — Android offline MVP (2026-12-18, emulator evidence)

App: `app/` (Expo SDK 56, TypeScript, Expo Router, `expo-sqlite`, `expo-file-system`). Design: `docs/superpowers/specs/2026-12-18-phase1-android-mvp-design.md`. Deliverable: `dist/learning-language-debugsigned.apk` (41,343,135 B, sha256 `97c4a5576787bf099bd5c7f1c7a07cb970b7e144395372e7192274d18dc62d47`, arm64-v8a only, debug-signed for local install; git-ignored). The APK declares **no Android permissions** (INTERNET, storage, overlay, vibrate, local-network are blocked in `app.json`).

| Check | Result | Evidence |
|---|---|---|
| `npm run typecheck`, `npm test` (app) | PASS: 23 tests (incl. 6 real-pack lookup tests via `node:sqlite`; skip with NOT RUN if the pack is absent) | run locally |
| Release build (`gradlew assembleRelease`, arm64) | PASS | APK above |
| Import of the real device pack on the emulator | PASS: copy 2.7–3.4 s, SHA-256 (pure JS) **123 s**, `quick_check`+meta 1.1–2.6 s, total ≈ 130 s | picker with both files; progress UI |
| Interrupted import (app killed at ~20% of verification) | PASS: leftover 266 MiB temp file removed at next start, app shows "pack needed", nothing activated | `df /data` 1.99 → 2.26 → 1.99 GB |
| English lookup `apple`, `Apple` | PASS: 1 headword hit, noun, CEFR level + source in detail | screenshots/UI dump |
| Traditional `蘋果`; Simplified `苹果`; `你好` | PASS: 2 / 2 (matched via form) / 1 hits; Simplified shown on detail | deep link `learninglanguage://q/<text>` |
| Numbered pinyin `ping2 guo3` | PASS: 3 hits (matched pinyin) | typed in the search box |
| Warm query time | ≈ 25 ms (UI-measured, includes JS and bridge); first query after start 200–800 ms | emulator, arm64 on Apple silicon |
| Airplane mode | PASS: lookups and saved words work; `ping` unreachable | `cmd connectivity airplane-mode` |
| Save word; restart; reinstall over the app | PASS: saved word and imported pack persist (`user.sqlite` in app storage) | force-stop / `install -r` |
| Content and user databases separate | PASS by design (two files, never attached; `PRAGMA query_only` on content) | code |
| Physical Android device | NOT RUN | emulator only |
| Pack version swap keeping saved words; old pack stays active when a *second* import fails | NOT RUN (only one pack version exists); redirect resolution is unit-tested | `tests/contentdb.test.ts` |
| Chinese typing with a real IME | NOT RUN (the emulator has no Chinese keyboard; text injected through the deep link) | — |
| Cold-cache timings, low-storage UI, TalkBack | NOT RUN | — |

Environment notes: the machine's existing `Medium_Phone` AVD had no definition files, so a new AVD `ClaudeTest` (API 37, arm64, Google Play image) was created by hand. The disk was nearly full during the build (≈ 9 GB needed); with your approval `npm cache clean --force` freed ≈ 8 GB.

## User-facing MVP, slice S1: shell (2026-12-18, emulator evidence)

Design: `docs/superpowers/specs/2026-12-18-user-facing-mvp-design.md` (approved; D1=A, D2=ts-fsrs, D3=user-supplied texts). S1 APK: `dist/learning-language-s1-debugsigned.apk` (sha256 `7f9cf69731e3191731c426cecda35fd41bdfa73c63f3c14eb439e3b6e1450b69`, git-ignored, debug-signed, arm64). Slice order: S1 shell, S2 library/decks, S3 study (FSRS), S4 home goals, S5 reader, S6 polish/APK.

S1 delivers: design tokens with light/dark/system theme (persisted), five-tab shell (Home, Search, Study, Read, Library; Study and Read are honest placeholders until S3/S5), English / 繁體中文 mode (persisted, filters Library and orders Search), first-launch onboarding (welcome, language and goal, dictionary setup with skip), Settings (theme, daily goal, dictionary data with import-new-version and remove-with-confirmation), `setting` table added to the user schema (additive, `CREATE TABLE IF NOT EXISTS`). New dependencies: `@expo/vector-icons` (icons, bundled fonts), `ts-fsrs` (installed for S3, not yet used).

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm test` | PASS (26 tests; 3 new settings tests: defaults, round-trip, hostile values) |
| Release build (arm64) | PASS |
| Onboarding on emulator (3 steps; pack already active shows "Dictionary ready"; finish goes to Home) | PASS |
| Onboarded flag, theme persist across force-stop | PASS (restart opens Home; dark theme kept) |
| Light and dark rendering of Home, Settings, Search results | PASS (screenshots viewed); 蘋果 rendered with Traditional glyph forms on the emulator (en-US locale) |
| Deep link `learninglanguage://q/<text>` still searches | PASS |
| Settings: remove dictionary (confirm dialog, then "No dictionary installed") | PASS |
| Re-import after removal; saved word 你好 still in Library afterwards | PASS (copy 2.9 s, verify 113 s, check 1.3 s, total 119 s) |
| Physical device, TalkBack, system dark-mode switch, font scaling | NOT RUN |
| CJK glyph forms on a phone with a non-zh-TW locale | NOT RUN (design risk 2 stays open) |
| Onboarding resume after kill mid-step | NOT RUN (only the `onboarded` flag is persisted; the step restarts from 1) |

## User-facing MVP, slice S2: library and decks (2026-12-18, emulator evidence)

S2 delivers: decks (create, rename, delete with confirmation; default "Saved" deck, per language), save-to-deck sheet on the word screen, personal note per saved word (autosaved), Library with Words and Decks views, deck detail screen. User schema is now versioned: `data/schema/user_migrations/002_decks.sql` (deck, deck_word, `saved_word.note`) and `003_backfill_default_deck.sql` (words saved before decks join "Saved"); each migration runs in its own transaction, re-checks the version under the write lock, and data from a newer app version is refused untouched. APK: `dist/learning-language-s2-debugsigned.apk` (sha256 `aeba7a660832fc7f3b8db2d91d8a00cf0443c27b914ea0cd92b4754851b83679`, git-ignored, debug-signed, arm64).

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm test` | PASS (38 tests: migration fresh/existing data/rollback/newer-version/stale-read/backfill, deck rules, FK behaviour, notes) |
| Python `test_schema`, `test_user_data` (user.sql unchanged semantically except `setting`) | PASS |
| Upgrade of a real v1 user DB on the emulator (v1 -> v2 -> v3 across two installs; saved word 你好 kept, joined "Saved") | PASS |
| Create deck, add word via sheet (two decks, counts update), note typed | PASS |
| Note persists after force-stop (autosave) | PASS after fix: the first build lost the note because Android does not blur a field when the keyboard hides |
| Delete deck (confirm): words stay in Library | PASS |
| Remove from saved: memberships cascade | PASS (unit test); NOT RUN on device |
| Physical device, TalkBack, long deck names / many decks, 10k saved words | NOT RUN |
| Library word search/filter by deck or status | NOT BUILT (deferred, see BACKLOG) |

## User-facing MVP, slice S3: study with FSRS (2026-12-18, emulator evidence)

S3 delivers: one flashcard per saved word that is in a deck (created automatically), Study tab with due/new counts per deck, review screen (recall, reveal, Again/Hard/Good/Easy with next-interval previews, undo of the last rating, progress, session summary), daily new-card limit from Settings, study sessions logged. Scheduling uses `ts-fsrs` 5.4.2 with default parameters and no fuzz (deterministic); all times are injected UTC. Each rating is one transaction (review_log row + card update), idempotent by event id, with an optimistic state check. Undo flags the log row (`undone_at_utc`, migration 004) and never deletes history. Removing a saved word asks for confirmation and deletes its card and review history together. Cards display from the saved snapshot and note, so reviewing works with no dictionary installed. APK: `dist/learning-language-s3-debugsigned.apk` (sha256 `b01b27c404fc338daa8f29eea2fe434246613a2de1dc60589059960ef36f265b`, git-ignored, debug-signed, arm64).

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm test` | PASS (51 tests; 13 new for cards/scheduler) |
| Mutation check on the scheduler code (4 deliberate breaks: due boundary `<`, no duplicate-event guard, undo ignoring a later review, no rollback) | all 4 CAUGHT by tests |
| Tested: state round-trip and corrupt state, one card per deck word, determinism, double-apply, rollback on failure, undo rules, due boundary, new quota across days and after undo, languages separate, deck counts, session duration, word removal cascade, interval labels | PASS |
| Emulator: Study counts, review a new card, reveal, undo (card returns to New), rate Easy, session summary, "All caught up" | PASS |
| Learning step requeue (Good -> shown again in-session as "2 of 2") | PASS |
| Review state survives app restart on device | NOT RUN (covered by DB-level tests only; the relaunch check hit Home before the tab loaded) |
| Kill app mid-rating on device | NOT RUN (rollback and idempotency are unit-tested) |
| Midnight rollover / timezone change on device | NOT RUN (day boundary is the device's local midnight; unit-tested with injected clock) |
| Review of 100+ cards, TalkBack, physical device | NOT RUN |
| English cards without a note show a "no meaning yet" prompt (D1=A) | built; not exercised on device (the only saved word is Chinese) |

## User-facing MVP, slice S4: Home dashboard (2026-12-18, emulator evidence)

S4 delivers: Home shows today's reviews against the daily goal (number, progress bar with accessible value, "N to go" / "Goal reached"), the current-language streak, and a "Start review" card with due/new counts (or "All caught up" / "No cards yet"). Goal and streak are per language (follow the English / 繁體中文 switch), count only non-undone reviews, and use the device's local calendar day; a streak stays alive until a full day passes with no review. The ring from the mockup is a progress bar (no new native dependency). APK: `dist/learning-language-s4-debugsigned.apk` (sha256 `81b9abcbd85157c9c6fb9d3179aa9c2368fe147e6a81785b4b4259d4c20b37f2`, git-ignored, debug-signed, arm64).

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm test` | PASS (56 tests; 5 new: streak cases incl. gaps, midnight, month/year and clock-change spans; today's count with inclusive day start, undone and language filters) |
| Emulator: after one review today Home shows 1 / 20, "19 to go", "1-day streak", "All caught up"; English mode shows 0 and "No cards yet" | PASS |
| Light-theme Home, goal-reached state, streak of several days, midnight rollover on device | NOT RUN |
| Streak lookback is capped at 400 days | by design (longer streaks display as 400) |

## User-facing MVP, slice S5: Reader with tap-to-lookup (2026-12-18, emulator evidence)

S5 delivers: the Read tab lists the texts you paste (per language, stored in `user.sqlite`, migration 005, up to 30,000 characters each), "Add text" form, a reading screen, and a lookup sheet. Tapping a word highlights it and opens a sheet with reading and meaning from the offline dictionary, "Save word" (goes to the default "Saved" deck like everywhere else) and "Details". Chinese is segmented by greedy longest match against the installed dictionary (headwords and variant forms, up to 8 characters); English by words (apostrophes and hyphens kept). Words are real nested `Text` elements, so hit-testing is the platform's own; the spike risk (Chinese character taps in running text) did not materialise. No new dependency and no new permission. APK: `dist/learning-language-s5-debugsigned.apk` (sha256 `664acf317ebbc89da92a19872c07a1078383ea62584962f33b607bd5c0ee3b04`, git-ignored, debug-signed, arm64).

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm test` | PASS (62 tests; 6 new: segmentation, rare characters, English words, candidate keys, dictionary key lookup incl. chunking, text storage and limits) |
| Emulator, Traditional Chinese: pasted text segments as 你好 / 我 / 喜歡 / 學 / 中文 / 今天 / 天氣 ... ; tapping 中文 in mid-sentence highlights it and shows Zhōng wén, "Chinese language"; tapping 喜歡 shows xǐ huan with glosses | PASS |
| Save from the sheet (button becomes "Saved"), word appears in Library; text survives app restart | PASS |
| English reading and lookup on device | NOT RUN (tokenizer unit-tested; same sheet code) |
| Text import from a .txt file | NOT BUILT (paste only; needs a document-picker dependency, see backlog) |
| Very long text (30,000 characters) performance on device; TalkBack | NOT RUN |
| Simplified-character text (matched only if the pack stores the variant as a form) | NOT RUN |

## Bundled dictionary and first-launch setup, plus S6 polish (2026-12-18, emulator evidence)

Delivered: the compact device pack from Phase 0.1 (`processed/phase0-real-device/20261218`, 266 MiB, unchanged) is staged into the APK as an Android asset (`assets/pack/`) by `app/plugins/stagePack.js` (an Expo config plugin; it verifies SHA-256 against the manifest before copying). On first launch the app copies it into app storage, checks size and database integrity, and activates it, showing a "Setting up your dictionary" screen with a progress bar and MiB counts. No manual import is needed to start learning; onboarding lost its dictionary step. The content database (`packs/.../content.sqlite`) and `user.sqlite` stay separate; a bundled-pack install never touches `user.sqlite`. On an app update that ships a newer version of the same pack the new one is installed and older versions are removed; a different pack the user imported is never overwritten. Manual import stays in Settings only ("Import a pack file"); "Remove dictionary" became "Reset to built-in dictionary". The APK still declares no permissions (no INTERNET). APK: `dist/learning-language-s6-debugsigned.apk` (176646554 bytes, sha256 `2d99a53d797a7ea8666e650dc72f636cefa90d231e51e872df79d5af28a159f6`, git-ignored, debug-signed, arm64).

| Measurement | Value |
|---|---|
| APK size | 176,646,554 bytes (168.5 MiB; the 266 MiB pack deflates to about 133 MiB inside it); previous APK without the pack: 43.9 MB |
| Installed on the emulator: app code (APK + optimised code) | 208 MiB |
| Installed on the emulator: app data (extracted pack + user data) | 267 MiB |
| Installed total | about 475 MiB (the pack exists twice: compressed in the APK, extracted for SQLite) |
| First-launch setup time (x86/arm64 emulator, 2 CPUs) | about 5 to 10 seconds, no network |

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npm test` | PASS (63 tests; new: when the bundled pack is installed, never over a different imported pack, never a downgrade) |
| Fresh install on the emulator, no manual step: setup screen, onboarding, Home, dictionary search "hello" works; relaunch goes straight to Home | PASS (4 of 4 consecutive fresh installs after the fixes below) |
| Light theme onboarding renders correctly | PASS |
| Saved vocabulary and study progress survive an app update that ships the same pack | NOT RUN on device (no reinstall over existing data after S6; `user.sqlite` is untouched by design and unit-tested separately) |
| Update replacing an older bundled pack version with a newer one | NOT RUN (only the decision rule is unit-tested) |
| Airplane mode / no-network device | NOT RUN explicitly (the app has no INTERNET permission, so it cannot use the network) |
| TalkBack, physical device, low-storage first launch (needs about 320 MiB free) | NOT RUN |

Bugs found and fixed while verifying (all would have hit a real first launch): (1) loads of the app could overlap; they now run one after another and the bundled install is single-flight. (2) Right after the move into place the pack file's size was briefly not readable, so activation reported failure in about half of the fresh installs; activation now waits and re-checks (up to about 2.4 s) and reports sizes if it still fails. (3) Settings writes (including "onboarded") no longer depend on the dictionary state. (4) Setup failures are shown on Home with their message instead of a generic card. I did not find why the size was briefly unreadable; the retry is a workaround, so a slow device could in principle need longer than 2.4 s.

## Limitations / blockers
- Fixture PASS does not establish study-content quality; the real pack is a Phase 0 verification artifact, not release content.
- 43 Octanove rows (differing-level duplicates) are quarantined pending a level policy.
- No Vietnamese glosses from real data (needs Kaikki-vi or user-owned data); no Taiwan-verified readings (needs TBCL/MOE terms check).
- The invariant "one level per lexeme per scale" is asserted by a real-data test, not enforced by the loader (final re-review minor): a future CSV could violate it without failing the build.
- Real pack is ~339 MiB (device profile 266 MiB, −21.5%) vs the design's "tens of MB" estimate: Phase 1 needs an on-device size budget; integer row keys (≈150 MiB estimated) is the next lever if the emulator import test shows 266 MiB is too heavy.
- Device profile limits: `source_record.original_text` and `raw_metadata_json` are NULL (collapsed-duplicate detail and raw source line live only in staging/raw); `derivedFrom.sha256` and the fixture flag are provenance claims, not verifiable from a standalone device pack; Android timings NOT RUN.
- TBCL (XLSX needs a dependency decision), Tatoeba, Kaikki, audio, FTS5/segmentation tokenization: not started.
- Phase 0 is committed locally (`ad7bb7b`, not pushed); Phase 0.1 changes are uncommitted. Review evidence is in `.superpowers/sdd/phase0/` and `.superpowers/sdd/device/` (git-ignored scratch).
- Open decisions are listed in docs/DECISIONS.md. Phase 1 requires explicit approval.
