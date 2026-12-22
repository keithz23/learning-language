# Decisions

- Approved (Phase 0 scope, 2026-12-18): Android-first, local-only, SQLite separation; manual file import.
- Approved (Phase 0 scope, 2026-12-18): ETL on Mac (Python stdlib), explicit source provenance and stable IDs.
- Record future decisions with date, reason, trade-offs and affected schema.

## 2026-12-18 — Content schema v0.2 (owner: language-sqlite-packs)
- **schema_version 1 → 2** (`INSERT OR REPLACE`). Reason: packs built under the v0.2 layout must be distinguishable from v0.1. Trade-off: v0.1 packs are not accepted by validators expecting 2.
- **schema_meta gains `pack_id`, `pack_version`, `fixture`** (written by `etl.schema.create_content_db`, not by the SQL file). Reason: a synthetic fixture pack must never pass as real content. Trade-off: keys are populated by code, so a hand-made DB lacks them and fails validation (intended).
- **UNIQUE(lexeme_id,type,value,source_record_id) on `pronunciation`**. Reason: idempotent rebuilds, no duplicate readings. Trade-off: the same reading from one source record cannot be stored twice (never wanted).
- **UNIQUE(sentence_id,locale,source_record_id) on `sentence_translation`**. Reason: idempotent rebuilds. Trade-off: one translation per locale per source record per sentence; alternates need distinct source records.
- `lexeme.identity_key` includes POS (English) / reading (Chinese) — convention only, no structural change. `user.sql` unchanged. Quarantine stays in staging, not in the pack.

## 2026-12-18 — Loader and identity (owner: language-data-etl)
- **zh identity key preserves pinyin case** (refined by the simplified-form entry below) (`zh|trad|pinyin` with strip only). Reason: lowercasing merged 1,186 key pairs (2,375 CC-CEDICT entries), e.g. 三 `San1` (surname) with `san1` (three). User-approved 2026-12-18. Trade-off: surname/common-word entries are separate lexemes, so later cross-source matching must handle case.
- **Identity collisions are refused, not merged.** 33 real CC-CEDICT keys have the same trad+pinyin but different simp (e.g. 執著 执着/执著); `load_cedict` raises ValueError naming the key. **SUPERSEDED by the next entry** (identity now includes simp; no exclusions remain).
- **Child-row ids depend on identity keys/ordinals only** (gloss ids also on text); never source_key, release or level. English forms/levels use INSERT OR IGNORE, so a repeat from another release/record for the same lexeme adds a source_record but no duplicate child row. `lexeme.source_record_id` = the record from the first load that created it (CEFR-J before Octanove).
- `load_synthetic_vi` only on `schema_meta.fixture='true'`; unknown key/ordinal raises ValueError.

## 2026-12-18 — zh identity includes Simplified (owner: language-data-etl; refines the pinyin-case entry above)
- **`zh_identity_key(trad, simp, pinyin_numbered)` = `zh|trad|simp|pinyin`** (case preserved, equal to the CEDICT entry key). Reason: 33 keys / 66 entries still collided on trad+pinyin (e.g. 執著 执着 vs 执著). User-approved 2026-12-18. Trade-off: orthographic variants of one word become separate lexemes; linking variants is a later explicit step. Real load now has 125,595 zh lexemes (one per entry) and no exclusions; `load_cedict` keeps a defensive ValueError if an identical key ever appears twice.

## 2026-12-18 — Build CLI and raw verification (owner: language-data-etl)
- **`raw/SHA256SUMS.txt` lists itself** with a hash that can never match (the sums file was created while being listed). `etl.cli` skips exactly that entry; every other entry is verified before and after the build (mismatch or missing file → exit 1; if the post-build check fails the freshly built pack is removed). `raw/` is never written; `--store`, `--staging` and the temp build dir under `raw/` are refused (exit 2).
- Fixture packs use `phase0-fixture` (locales en/zh/vi, fixture=true); real pack `phase0-real` (locales en/zh, no vi). Pack version defaults to today's UTC date; an existing `<pack_id>/<version>` is refused (exit 1) before any work. Staging reports go to `staging/<slug>/<release version>/`.

## 2026-12-18 — Phase 0 data-handling rulings (owner: controller; spec = binding authority)
- **Octanove duplicates.** Rows with the same (headword, raw POS) and the SAME CEFR level are one lexeme: first row imported, later rows counted `duplicate_collapsed`, all rows' locator/notes/original_text kept in `raw_metadata.merged_rows` (they are often distinct senses distinguished only by `notes`). Rows in a group with DIFFERENT levels are all quarantined ("conflicting duplicate: differing CEFR"). Real result: 38 collapsed, 43 quarantined + 1 empty-POS = 44 rejected. Cost if wrong: those 43 rows are not in the real pack until a human picks a level policy. The plan's wording ("conflicting duplicate pair") was ambiguous; the spec said "e.g. different CEFR".
- **CEFR-J scale labels.** CEFR-J levels use scale `CEFR-J`; Octanove C1/C2 use `CEFR-J-Octanove` (different licence: CC BY-SA 4.0). A headword+POS in both files is one lexeme with two level rows.
- **Unmapped POS.** `map_pos` is case/space/underscore tolerant; anything outside the fixed table (incl. Octanove `vern`) becomes `unknown` with the raw POS in `raw_metadata`. Empty POS is quarantined (no identity).
- **CC-CEDICT senses.** One `sense` per `/`-segment (ordinal = `source_sense_key`); `Taiwan pr.` and `CL:` text stay inside the gloss and are NOT promoted to verified zh-Hant-TW readings; lexeme locale is `zh`, script Hant for the lemma, Hans form only when different; `pinyin-numbered` verbatim plus derived `pinyin-marked`. `lve4`-style `v` for ü is not converted (CEDICT uses `u:`).
- **Pack safety.** `packId`/`packVersion` must be single safe path components (`^[A-Za-z0-9][A-Za-z0-9._-]*$`, fullmatch) in build, validate and current.json; read-only SQLite opens go through `etl/sqlite_ro.py` (percent-encoded URI) because paths with `#`, `?`, `%` broke the naive form; raw SHA256SUMS entries must be contained in `raw/` (no `..`, absolute, backslash, NUL, symlink escape).
- **Pack size (limitation).** Real `content.sqlite` is 339 MiB (355,397,632 bytes) versus the design doc's "tens of MB" estimate. Estimate error, not a defect; `validate_pack` max stays 512 MiB (~37% headroom). Review measurement: `source_record.original_text` + `raw_metadata_json` are only ~9.6 MB of it. The bulk is 36-character UUID text keys (ids and foreign keys) plus the UNIQUE autoindexes (pronunciation/form/gloss autoindexes ≈ 79 MB; the gloss text is stored twice, in the table and in its UNIQUE index). Candidate levers for Phase 1's on-device size budget: integer row keys, and dropping build-only UNIQUE indexes from the shipped pack (then VACUUM, compression).
- **Invalid UTF-8 input fails the build loudly.** A source file that is not valid UTF-8 raises `UnicodeDecodeError` (a `ValueError`), which the CLI reports as `error: ...` with exit 1 (no traceback, no pack, no staging). It is deliberately not quarantined: a byte-level encoding problem means the whole file is untrustworthy, not one row. Locked by `test_invalid_utf8_input_fails_cleanly_not_quarantined`.
- **No git during Phase 0 work.** The folder was not a git repository while Phase 0 was built and reviewed (snapshot diffs under `.superpowers/sdd/phase0/`, git-ignored scratch); after the user's approval it was initialised and Phase 0 committed locally (`ad7bb7b`, not pushed).

## 2026-12-18 — English identity keeps case (owner: language-data-etl; refines "Loader and identity")
- **`en_identity_key(lemma, pos)` = `en|clean(lemma)|pos`** (case preserved; `lookup_key` still casefolds for search). Reason: casefolding merged CEFR-J `March` (A1, the month) with `march` (B1, verb/noun) into one lexeme with two levels on one scale. User-approved 2026-12-18. Trade-off: case variants are separate lexemes, so cross-source matching and lookup must handle case (search goes through `lookup_key`). Real result: 9,757 English lexemes, 9,853 level rows, 96 lexemes with two level rows (CEFR-J + Octanove overlap only, different scales), none with two levels on one scale.
- `load_en_levels` keeps INSERT OR IGNORE only for the legitimate CEFR-J/Octanove overlap (same exact identity key); an existing lexeme id with a different lemma/POS raises ValueError. A slash variant equal to its lemma (`emphasize/emphasize`) creates no `variant` form.

## 2026-12-18 — Pack re-activation and strict pack contents (owner: language-sqlite-packs)
- **Re-activating an installed packId/packVersion with different content is refused** (`PackError`, store and `current.json` untouched). The incoming manifest must equal the installed one (artifact path/sha256/bytes, locales, fixture flag, source releases); identical content stays idempotent. Changed content needs a new packVersion.
- **`validate_pack` is strict about contents:** only `manifest.json`, the manifest's listed artifacts and the directories leading to them may exist. Any other file, unlisted directory, symlink (anywhere, including `manifest.json`), special file (FIFO/device) or duplicate artifact path is a `PackError`. **Hidden dotfiles such as `.DS_Store` are rejected too** (decision: no exemption; a pack must be built by `build_pack`, and an allowlist for OS litter would be a standing hole). Trade-off: a pack copied through Finder may need its `.DS_Store` removed.

## 2026-12-18 — Scale labels and adapter row validation (owner: language-data-etl)
- Scale labels are constants in `etl/cefrj.py` (`SCALE_CEFRJ = "CEFR-J"`, `SCALE_OCTANOVE = "CEFR-J-Octanove"`) used by the fixture and real builds and the tests; `parse_cefrj` and `load_en_levels` raise ValueError for any other scale (fixture and real packs used different spellings before).
- `parse_cefrj` quarantines rows whose column count differs from the header ("bad column count") and rows whose level is outside the allowed set for the file ("invalid level"; CEFR-J A1-B2, Octanove C1-C2; overridable with `levels=`). Previously short rows were padded and extra columns dropped. Real counts are unchanged (7799/7799/0/0 and 2136/2054/44/38).

## 2026-12-18 — Light device profile approved (owner: language-sqlite-packs)
- User approved the design in `docs/superpowers/specs/2026-12-18-phase0_1-device-profile-design.md` (approach A; chosen over integer keys and over keeping the 339 MiB pack). Estimated saving ~20% (265–285 MiB), not the earlier 230–250 MiB estimate. Omitted fields/indexes and gate thresholds are listed in that spec and restated below with measured results.

## 2026-12-18 — Device profile implemented (owner: language-sqlite-packs)
- **Result:** real device pack 278,908,928 B (266.0 MiB) vs full 355,295,232 B (−21.5%, gate ≥15%; 0 free pages after VACUUM); senses and pinyin lookups went from table scans (≈9–15 ms) to index searches (≈0.25 ms p95); fast lookups are within ≈0.01 ms of the full pack (0.076–0.077 vs 0.064–0.070 ms p95, fresh connection). Evidence JSON in `docs/evidence/`.
- **Omitted from the device pack:** `source_record.original_text` and `raw_metadata_json` (set NULL; columns kept); the build-time UNIQUE constraints on `form`, `sense`, `gloss`, `pronunciation`, `level_assignment`, `source_record`, `sentence_translation` (their enforcing autoindexes). **Added:** `form_by_lexeme`, `sense_by_lexeme`, `gloss_by_sense`, `pronunciation_by_lexeme`, `level_by_lexeme`, `pronunciation_by_value` and `sqlite_stat1` (`ANALYZE`; its companion `sqlite_stat4` is dropped because it is build-machine-dependent and slows connection open; a final `VACUUM` removes the free pages the drop leaves and compacts partly-filled pages, ≈ −4.7%). Everything else (tables, columns, ids, rows, `lexeme_lookup`, `form_lookup`) is identical.
- **Labelling:** `packId` = `<full>-device`, same version; manifest `profile: "device"` and `derivedFrom {packId, packVersion, sha256}`; `schema_meta` `profile`, `derived_from_*`. `validate_pack` checks the device schema as follows: table set, `table_info` of every table, each index by tbl_name + normalised SQL, autoindex counts, no views/triggers, exact `schema_meta` keys, audit columns NULL. It does NOT compare table-level DDL (CHECK, FOREIGN KEY, which column carries a UNIQUE) or `sqlite_*` tables; that gap also exists for full packs (which have no schema check at all) and must be a requirement of the Phase 1 import/validator design; a pack without `profile` that carries device keys is refused. `derivedFrom` and the inherited fixture flag are provenance claims (not verifiable from the device pack alone).
- **Calls:** thresholds (perf p95 ≤ max(1.25×, 1 ms); size ≥15%), NULL (not delete) audit columns, `pronunciation_by_value` for pinyin exact search (toneless pinyin needs derived keys, a Phase 1 dictionary decision), child rows clustered by parent.
- **Not done / follow-ups:** integer keys / `WITHOUT ROWID` (second schema; only if 266 MiB proves too large on a device), FTS5, Chinese segmentation index, Android measurements, cold-cache numbers, table-level DDL (CHECK/FK) beyond `table_info` is not compared by the validator.
- **What pack validation does not protect against (any profile):** the manifest is self-attesting (sha256, no signature): anyone who edits rows and recomputes the hash passes, including duplicate child rows under new ids (the dropped UNIQUE guards are not enforced in a device pack; primary keys still hold) and forged `derivedFrom`/`fixture` claims. In scope per DATA_CONTRACT (hash, path, integrity and FK checks only). Runtime code must not assume child rows are unique; `resolve_ref` relies only on lexeme primary keys and `content_redirect.old_id`.
- The pack does not store a list of omitted fields; the `profile: "device"` label plus this entry and the design spec are the documentation.
- **VACUUM (user-approved 2026-12-18):** last file-changing step of `derive_db` (after ANALYZE, stat4 drop, commit, DETACH); integrity and FK checks run on the vacuumed file. Costs ≈2 s and scratch space of roughly 2–3× the pack size in the temp directory (SQLite temp file + journal; a full disk raises `sqlite3.Error` → `PackError`, covered only by a mocked test). Pack bytes embed the writer's SQLite version, so byte-identity holds per SQLite build, not across builds.

## Phase 1 decisions (2026-12-18, user-approved design; calls marked "mine" were made during implementation)
- Pack reaches the device by **user import** (file picker, two files), never bundled, never downloaded.
- **Verification = size + full SHA-256 + `quick_check` + `schema_meta`/manifest cross-check.** SHA-256 runs in JS (`@noble/hashes`, 4 MiB chunks, progress shown) because Expo has no native streaming SHA-256: 123 s on an emulator, probably slower on phones. Kept because it is the strongest check and import is one-time (mine). Faster options are in BACKLOG.
- Only **device-profile, non-fixture** packs are importable (mine). Same id+version with different content is refused (as in Phase 0).
- `expo-sqlite` has no read-only open flag, so the content DB is opened with `PRAGMA query_only = ON` (mine).
- **No Android permissions** (blocked in `app.json`) to enforce local-only at the OS level (mine); consequence: no future network feature without an explicit change.
- Lookup is exact only: headword (English lower-cased key), form (Simplified/variant), numbered pinyin (spaced or not, with case variants). Results cap at 50. Duplicate-looking Chinese entries (e.g. two 蘋果 with different pinyin case) are shown as stored: they are distinct lexemes by the Phase 0 identity rule.
- Release APK is **debug-signed** and arm64-only for local install; Play-store signing/packaging is out of scope.
- `learninglanguage://q/<text>` deep link pre-fills search (used for emulator tests because adb cannot type Chinese; mine).
- `android/` is generated (CNG) and git-ignored; `app.json` is the source of truth.

## User-facing MVP decisions (2026-12-18, approved design)
- D1=A: English study ships with word + CEFR level + POS and a user-written note as the answer (the pack has no English definitions); a separate, separately approved data task may add definitions later. D2: `ts-fsrs` for scheduling. D3: reader texts are user-supplied only.
- Settings are key/value rows in `user.sqlite` table `setting` (additive; the existing user DB is never replaced). Invalid stored values fall back to defaults.
- "Remove dictionary" deletes only the `packs/` directory; user data is untouched (verified: saved word survived remove and re-import).
- Test-only deep link `learninglanguage://q/<text>` kept (shows a normal header).

## S2 decisions
- Saving a word always files it in the language's "Saved" deck; extra decks are opt-in via the sheet. Pre-existing saved words are backfilled into "Saved" by migration 003 (found in review: without it S3 would have skipped them).
- Notes autosave 500 ms after typing stops, on blur and on leaving the screen. Max 500 characters; blank clears.
- Deleting a deck never deletes words; "Saved" cannot be renamed or deleted from the UI.

## S3 decisions
- Library: `ts-fsrs` 5.4.2 default parameters, no fuzz; `scheduler_version` = `ts-fsrs@<installed version>` (a test pins it to the installed package).
- Undo flags the log (migration 004) rather than deleting, to keep history append-only; only the latest un-superseded rating can be undone.
- Removing a saved word deletes its card and review history (after confirmation): the user's own data, explicit and irreversible, stated in the prompt.
- Cards due again within 30 minutes of a rating are re-shown in the same session (learning steps).
- New cards are introduced oldest-saved first; the daily new limit counts first reviews made today (undone ones do not count).

## S5 decisions
- Reader texts are user-supplied only (D3); stored locally in `reader_text` (migration 005). Deleting a text never touches saved words or cards.
- Tap-to-lookup uses nested `Text` `onPress` (platform hit-testing) instead of measuring characters; verified on Android for Chinese.
- Chinese segmentation: greedy longest match (max 8 characters) against `lexeme` and `form` keys, computed once when the text opens.

## Bundled dictionary decisions
- The compact device pack is shipped inside the APK (user request) and installed once into app storage; content and user databases remain separate files. Phase 0 and 0.1 outputs are reused unchanged; the ETL is untouched.
- Bundled installs verify size and `quick_check` but not SHA-256 (build-time hash check and APK signature instead), to keep first launch short. Manual imports still verify SHA-256.
- Auto-install only when no pack is active or the active one is an older version of the bundled pack. A pack the user imported manually is never replaced automatically.
- "Remove dictionary" in Settings is now "Reset to built-in dictionary" because the app reinstalls the bundled pack on the next load.

## 2026-12-19 — Product direction and data constraints (owner: user directive; recorded by the lead agent)
- **Direction:** the product is a complete offline-first English and Traditional Chinese learning application, not only a dictionary and flashcard app. Roadmap: `docs/roadmap/updated-roadmap.md`.
- **Restricted datasets are not bundled** without verified redistribution rights. Evidence: `docs/evidence/source-license-evidence-2026-12-19.md` (TBCL and TOCFL lists: all rights reserved; ivankra/tocfl: no license; the old "CC BY; verify" note on TBCL in SOURCES.json had no support and was corrected). A user-supplied local copy may build a pack flagged `redistributable: false`, never committed or shared.
- **Independent curation is allowed where legally appropriate** and is labeled "Starter (curated)" (scale `starter-curated`), keeps provenance, is selected by documented criteria and human review, and is never presented as or derived from an official TOCFL/TBCL/TOEIC classification.
- **Provenance and attribution** are preserved for every shipped row; evidence classes (source, mapped, reviewed, inferred, generated, missing) govern what the UI may show as fact.
- **Correction to the Phase 6.1 audit:** English thematic tags do exist locally (raw CEFR-J, 2,157 rows, nouns).

## 2026-12-19 — PROPOSED, not approved (Phase 6.2 plan)
- Separate learning pack (`learning.sqlite`) next to the unchanged dictionary pack (schema 2); no `user.sqlite` change in 6.2; dictionary enrichment adds rows to existing tables. Alternative (schema 3 inside `content.sqlite`) is described in the plan. Awaiting your decision.
- Curated lists are stored as CSV (stdlib only), not YAML.

## 2026-12-19 — Slice A decisions (owner: language-data-etl)
- Topic labels map only through `taxonomy/topic_map.csv` (field + case-insensitive label → slug, kind, rule id). Variants are listed explicitly (spelling: "Ways of traveling", "Art"); no fuzzy matching. Singleton unmatched labels ("Hobbies and lifestyles", "Dimensions", "Adjectives: personality, description, feelings") stay **unmapped** rather than guessed.
- `Collocation` and `Idiomatic expressions` are function tags, kind `non-topic`; "darling" and "重複？" are `stray`. Neither appears in any candidate list.
- Slugs are one-to-one with source labels except where the same label occurs in several fields (CoreInventory 1/2 and Threshold "Education", "Food and drink", "Shopping" share one slug). Starter themes are a separate file (`starter_themes.csv`); "shopping" combines `shopping` and the broad `town-shops` tag, flagged for review; "transportation" uses only "Ways of travelling" (Threshold "Travel" is a different category).
- Candidate lexeme ids use the loader's identity function, so they equal the pack ids (verified against the real device pack).

## 2026-12-19 — Slice B decisions (owner: language-sqlite-packs)
- **Separate learning pack approved and implemented** (`learning.sqlite`, schema v1, own manifest with `packKind: learning`). It never goes through `etl.pack.validate_pack`, which refuses unknown tables; it has its own validator. The dictionary schema (v2) and `user.sqlite` are unchanged.
- `text_item` and `exercise` are **not created** in schema v1 (no data, no consumer); they arrive additively in learning schema v2 when Phase 8/10 need them. This replaces the "reserved" wording in the 6.2 plan.
- `generated` is not a valid evidence value anywhere; `inferred` is storable but a shippable pack may not contain it.
- Each source release carries `redistributable`; a pack declared redistributable may not contain a non-redistributable source. This is the mechanism that keeps user-supplied or restricted material (TBCL/TOCFL) out of shared builds.
- Level scales in a learning pack: `starter-curated` (label "Starter (curated)" required) or the exact slug of a source release present in the pack. Anything else, including TOCFL/TBCL/TOEIC without a source, is refused.
- Topic titles come from the source label of the first map row; no editorial title is invented. Unresolved dictionary refs fail the build.

## 2026-12-19 — Slice C decisions
- Starter lists are CSV files with a '#'-comment header holding the selection criteria; the file is the review surface and the source of truth for the curated set. They are generated from slice A candidates and refreshed without losing human decisions (keyed by lexeme_key).
- Starter scope is A1 and A2 only; B1/B2 candidates stay in `curriculum/en/_candidates/`.
- The generator never sets a decision, reviewer or date. `pending` rows may not carry a reviewer; any other decision requires a reviewer and an ISO date. Only non-pending rows count as reviewed; "thin" means fewer than 20 reviewed `keep` rows.
- The files contain no meanings, translations or examples; the column set is closed and enforced.
- Not built: loading reviewed lists into a learning pack (needs reviewed content first), a Chinese list.

## 2026-12-19 — Phase 7 decisions
- Guided lessons are built from verified dictionary data (English by CEFR-J level, hash order, no meaning) or from learning packs that carry only source/mapped/reviewed items. The app does not read `curriculum/` at all; pending content cannot appear by construction.
- Chinese gets no automatic "next words" list: without level or frequency data every automatic order surfaces obscure characters (measured). Learners pick words by pinyin or use approved packs.
- Preferences are per language via additive `setting` keys with fallback to the previous shared keys (no migration, no behaviour change for existing users).
- Lessons reuse saved_word/deck/card/FSRS. A lesson never writes a review: cards start New and obey the daily new-card limit, so lessons cannot distort scheduling or history. Lesson completion is a `study_session` row with activity `lesson`.
- A curated lesson level is displayed as "Starter (curated) <label>", never with an official scale name; the reader shows a level only as stored.
- Learning packs install from a user-picked manifest.json + learning.sqlite, verified in a temp folder (hash, size, schema table set, lp_meta, evidence) before an atomic move; existing packs are never overwritten.

## 2026-12-19 — Phase 7.1 decisions
- **English definitions live in `sense.definition`, not `gloss`.** Glosses are translations (CC-CEDICT English, future Vietnamese); a WordNet definition is a monolingual definition. The UI labels it "English definition". Rejected: storing as `gloss` with language `en` (would blur with Chinese→English glosses and with Vietnamese).
- **OEWN is enrichment only.** It attaches to existing lexemes by lemma + POS; it creates no lexemes or levels (the dictionary stays CEFR-J/Octanove/CC-CEDICT-defined, stable ids unchanged). Exact-case lemma beats case-fold; no stemming. All senses are kept in WordNet order; screens show the first one or two.
- **New pack version instead of editing 20261218.** The Phase 0.1 pack is immutable; `phase0-real` 20261219 and `phase0-real-device` 20261219 are built from raw with `--oewn`. The app's existing bundled-upgrade path replaces the old dictionary and keeps `user.sqlite`.
- **Per-dataset retrieval stamp.** `raw/RETRIEVED_AT.txt` belongs to the first batch; a later dataset carries its own `RETRIEVED_AT.txt` next to its file, listed in `SHA256SUMS.txt`. The OEWN license is read from the file's `<Lexicon license>` and a mismatch refuses the build.
- **Review tool is local-only stdlib.** No framework, no database, no auth: it edits the canonical CSVs the validator already guards, and refuses anything that does not validate. A decision needs a reviewer name; there is no bulk approve. Rejected: a web app or spreadsheet sync.
- **Nothing is bundled unless approved and redistributable.** `stageLearningPacks` and `bundledPackProblem` refuse fixtures and `redistributable: false`; an empty source folder stages nothing.
- **`raw/` unlock.** Adding a dataset needs writing under `raw/`, which is read-only; it was unlocked just for the user-approved download and sums registration, then re-locked.

## 2026-12-19 Pack pointer and old-version cleanup (Phase 7.1 stabilization)
- The pointer `packs/current.json` is overwritten in place when it exists (`File.move` does not replace an existing file on Android). An install counts as successful only when the active pack is the one just installed.
- Old pack versions are deleted only when the pointer names the new version (`staleVersionsToDelete`); a failed swap leaves the previous pack and the user data intact.
- English definitions are shown as WordNet senses in WordNet order; the UI states they are not matched to the CEFR-J sense. No sense matching is guessed.
- Bottom tab labels do not scale with the system font (five labels share one row); everything else does.

## 2026-12-19 Phase 8 slice A: reading pack kind (owner: language-sqlite-packs)
- **A new pack kind `reading` (`reading.sqlite`, schema `data/schema/reading.sql` v1), not a v2 learning pack.** Reason: the app validates learning packs against an exact table list and schema version 1, so extending `learning.sql` would break every existing learning pack. Trade-off: a second small loader; it reuses the learning-pack manifest shape, source_release/source_record provenance, evidence classes, `dictionaryCompatible` and `bundledPackProblem` instead of duplicating them.
- **Unapproved content cannot be stored.** `passage.review_status` is `CHECK = 'approved'` with reviewer and date NOT NULL; the builder refuses `pending|unsure|drop|keep|rejected` (one such passage blocks the whole pack); the app re-checks at open time. Questions carry `source|reviewed` evidence only: generated questions never ship.
- **Length and reading time are computed at build time** (en words, zh Han characters; 120 words/min and 150 characters/min as an estimate shown as "about N min"), and the validator recomputes them from the stored text.
- **Level labels:** scale `reading-curated` requires the label "Reading (curated)"; any other scale must match a source release, so an official-looking label (CEFR, TOCFL, TBCL, TOEIC) without a source is refused. User-imported texts have no level.
- **Sentences are explicit in the spec** (paragraphs are lists of sentences): no segmenter is needed at build time and a reviewer sees exactly what is stored. Vocabulary references carry the surface form and a stable `lexeme_ref`, checked against the dictionary pack.
- No user-schema change in slice A (progress, bookmarks and analytics are slice D).

## 2026-12-19 Phase 8 slices B–F (owner: language-learning-engine / language-dictionary)
- **User schema v6 and v7 (additive).** v6 `reading_state(source_kind, source_id, language_code, position, total, bookmarked, completed_at_utc, last_read_at_utc, seconds_read)`; v7 `quiz_result` and `reading_event(lookup|save|known)`. Reading time reuses `study_session` (activity `reading`). Pack passages are keyed by the stable passage id (independent of the pack version). No existing row is modified.
- **Vocabulary state is derived, not stored:** saved = `saved_word`; learning = at least one non-undone `review_log` entry (or status `learning`); known = `saved_word.status='known'`; unknown = dictionary entry not saved; not in dictionary = no entry. Languages are independent (every query is scoped). Highest state wins for homographs.
- **"Known" suspends, never deletes.** `setKnown` sets `status='known'` and suspends the card; `ensureCards` skips known words; "Not known" restores it. History is untouched. No second scheduler.
- **English base forms are guesses.** Evidence class `inferred`: shown only as "a possible base form, a guess from the word ending", used to carry a word's state, never stored or shipped. No irregular-verb list is invented.
- **Chinese unrecognised characters are tappable** and shown muted; segmentation is the existing greedy longest match.
- **Reader preferences** (highlight, text size, line spacing) are global settings in the `setting` table; theme stays the app-wide light/dark setting.
- **Questions never auto-generate.** `exercises.ts` only grades questions stored in an approved pack; cloze accepts the listed answers (case-insensitive for English, exact for Chinese).
- **Pack importers write the manifest in place** (a moved file went missing on Android); an install folder without a manifest is deleted on the next import.

## 2026-12-19 Phase 8 closure and content track
- **Crash:** the React Native `onHostPause` assertion is treated as a framework/emulator lifecycle race (not reproducible, no project frame); no app change. Re-open if it reproduces on a physical device.
- **Content track reuses the existing pipeline.** Drafts are JSON files in `curriculum/` (reading drafts), validated by `etl/content.py`, reviewed in the existing review server, assembled into the existing reading pack. No new pack kind, no second review tool.
- **Per-facet review, all facets required.** Six facets (text, translation, vocab, questions, labels, source); a passage is production-eligible only when all are approved by a named person; any edit resets the touched facet. Generated content is never auto-approved.
- **Curated labels are `Reading (curated) Beginner 1|2`,** not A1/A2, to avoid reading as CEFR.
- **Preview sideload pack instead of bundling.** For device testing of unreviewed drafts a `--preview` fixture pack is built and sideloaded; the APK bundles no reading content. The pack schema's `evidence='reviewed'` is a schema requirement, so the app overrides the label to "UNREVIEWED draft" when the reviewer field starts with "UNREVIEWED".
- **Not packed yet:** grammar references, audio/transcript references, Vietnamese explanations (kept in drafts for Phase 9/10 schema work).
- **Original-content licence** is an owner decision (SOURCES.json entry `project-original-drafts`); the source release is `redistributable: false` until set.


## 2026-12-20 Phase 9: listening, dictation, shadowing (owner: language-learning-engine; schema: language-sqlite-packs)
- **One local native module, no new dependency.** expo-audio/expo-speech cannot build offline (media3 is not in the Gradle cache; installing would be an unapproved download), so `app/modules/learning-audio` wraps `TextToSpeech`, `MediaPlayer`, `MediaRecorder`. Gives honest voice facts (`isNetworkConnectionRequired`, `notInstalled`), a single engine, and `synthesizeToFile`.
- **Voice policy:** en-US > en-GB > other English (labelled); zh **zh-TW only**, never silently zh-CN; "offline" claimed only when the platform reports it; the native `strictRegion` flag refuses a language-only zh match.
- **Audio is its own pack kind** (not reading schema v2): no migration, v1 reading packs untouched; clips by stable passage id + sentence ord; sentence-level sync only (no invented word timing); production = approved recorded audio only.
- **Dictation is deterministic and documented** (`docs/DICTATION.md`): weighted edit-distance alignment (substitution 3, gap 2), contractions accepted either way by default, Chinese per character, simplified never accepted unless the learner opts in.
- **Microphone:** permission requested only on a Record tap; recording stops when the app backgrounds (the take is kept); no scores; recordings deletable individually, all at once, and with their text.
- **Install safety:** `sweepInterrupted` is now a tested pure planner (`packSweep.ts`) and nothing is swept while an install runs in the process (`guardInstall`), so cleanup cannot delete an active or valid pack.
- **Release gating unchanged:** all 20 draft passages stay pending; no audio draft exists; the preview audio pack is machine-generated, labelled PREVIEW in the UI, and refused for bundling.

## 2026-12-20 Phase 10: grammar, exercises, mistakes, plan (owner: language-learning-engine; schema: language-sqlite-packs)
- **New pack kind `grammar` (`grammar.sqlite` + manifest).** Same trust model as reading/audio (builder + validator, schema equality, sha256, production = approved only, preview = fixture). Existing pack kinds untouched. Review facets: explanation, examples, exercises, vocab, labels, source; an approval stores a content hash, so editing afterwards voids it.
- **Levels are our own** (`grammar-curated`, Foundation 1-3). Any CEFR/TOEIC/TOCFL/TBCL/HSK/IELTS/TOEFL wording is refused by the validator.
- **Grammar scheduling is separate** (`grammar_state`, `grammar_review_log`): same ts-fsrs algorithm and `SCHEDULER_VERSION`, whole-day intervals, one rating per practice set (<60% Again, 60-79% Hard, >=80% Good, never Easy). Reason: a concept is practised as a mixed set, not one card; vocabulary `card`/`review_log` stay untouched. Practice before the due date is extra practice and does not reschedule. Only the first attempt per exercise feeds rating and mastery.
- **Mastery thresholds** in code (`THRESHOLDS`); lesson completion is not mastery; self-assessed answers never count.
- **Attempt history is shared and not duplicated:** `exercise_attempt` (grammar + reading) is the only new attempt log; the Mistake Notebook is a read model over it, `dictation_attempt` and `review_log`; the only extra table is `mistake_dismissed`. Attempt key is the stable exercise id (exercise keys are only unique within a lesson).
- **Daily Plan v2 is pure and stores nothing** (preferences in `setting`): no backlog accumulation, reasons on every item, languages independent. No adaptive model (Phase 12).
- **No runtime LLM in Phase 10.** `learnerContext.ts` is a local, versioned snapshot for a future opt-in feature.
- **Grammar pack install copies (not moves) the database and verifies it before writing the manifest.** A move left only the manifest on the emulator; install also clears a version folder that has a manifest but no database.
- **Audio policy (refined):** production audio need not be human-recorded, but is allowed only with verified distribution rights, recorded provenance, reviewed quality and pronunciation, and approved content. macOS-generated preview audio stays preview-only. Existing gates are unchanged.

## 2026-12-21 Phase 11: curriculum, learning path, pack management (owner: language-learning-engine; schema: language-sqlite-packs)
- **New pack kind `curriculum`** (`curriculum.sqlite` + manifest, schema v1). Structure only; content is referenced by stable id from the dictionary, grammar and reading packs. Module is `etl/units.py` (the existing `etl/curriculum.py` stays the Phase 6.2 starter-list tool). Production = every unit has all 7 facets approved and every grammar concept it uses is approved; preview = fixture, never bundled.
- **Progress is derived** from existing history plus explicit marks; the user DB only gains `curriculum_activity_state` and `curriculum_assessment_attempt` (migration 010). Completed, passed and mastered are three separate things.
- **Plan engine v3:** weights replace the fixed 60/40 (default 5/5, `first` only breaks ties); minutes 5-120; pause per language; optional target date shown as arithmetic only; unit activities first when the path is on.
- **One installer for all pack kinds, copy-only, manifest last, rollback and recovery.** `File.move` is no longer used. The root cause of the earlier move failure was not determined; this is a workaround, not a diagnosis.
- **Contractions:** `'s` and `'d` are ambiguous (is/has/possessive, would/had) and are no longer expanded; authors list contracted answers explicitly. Unambiguous ones (n't, 'll, 're, 'm, 've, can't, won't) are still normalised.
- **Speaking and writing are self-assessed tasks:** no recording, no grading, no scoring.
- **Reading mistake retry** opens only the missed question (`quiz/[id]?only=<ord>`); a one-question retry never replaces the passage's quiz result.
- Learner context v2 is local counts and ids only; no AI, no cloud.

## 2026-12-22 Phase 12.1: optional AI foundation (details in `docs/AI.md`)
- **AI is off by default and never a dependency.** One entry point (`service.ts`) that returns a labelled result and has no access to learning records. A test enforces the boundary.
- **No fallback between providers.** The selected provider runs or the request fails with a reason, so local use can never turn into a paid call.
- **Network use needs a separate build.** `aiNetwork` is its own build type and application id; the default APK keeps no INTERNET permission. Local servers are limited to private addresses in code.
- **AI answers live in `ai.sqlite`, not `user.sqlite`.** No migration, and clearing them cannot touch learning history. Preferences use the existing `setting` table; API keys are never stored.
- **Invalid output is refused, not repaired or retried.** Facts the app knows (answer key, missed words, installed lessons, dictionary membership) are checked in code.
- **Lookup is exact, not semantic.** No embeddings in this phase.
- **Models are imported by the learner, never downloaded by the app.** Accepted licences: Apache-2.0 and MIT. Large files use a new `direct` mode of the shared installer (one copy, manifest last).
- **Own native module `learning-files` for copying and hashing models.** expo-file-system 56 loses the file descriptor of a `content://` file when the garbage collector runs ("Bad file descriptor", reproduced on the emulator).
- **No engine is linked into the app yet.** llama.rn is the proposed route for 12.2, in a separate build so that the default APK does not grow.

## 2026-12-22 Phase 12.2 readiness: how a model earns its place
- **Format checks are not evidence of teaching quality.** A fake server with placeholder answers passed 80 of 80. Decisions use blind human ratings.
- **AI ratings never count towards a verdict**, whoever wrote the answer. They are flags for the human raters. Enforced in `ai-eval-lib.mjs`.
- **No default model until a phone test and the human evaluation are done.**
- **The held-out set is not used for tuning.** A case that is used for it is retired.

## 2026-12-22 Easier import (owner: language-sqlite-packs)
- **One zip per set of packs.** The app checks size and SHA-256 of every pack through the existing installer, so the bundle adds no trust of its own.
- **Exception to "no unreviewed content in an APK", approved by the owner for private testing:** only the `preview` build type, with its own application id and name, may contain draft packs. The default and network builds do not get the file, and the bundling gate for release content is unchanged. Do not distribute the preview APK.
- **Drafts are installed once per bundle**, so a pack the learner removes stays removed.

## 2026-12-22 Android backup and AI model status (owner's decision)
- **Cloud backup is off by default in every build type**: `allowBackup=false` plus extraction rules that exclude all app data. Expo's default had it on. No data on the phone is changed.
- **Phone-to-phone transfer stays possible**, because the owner starts it, it does not go through a cloud backup, and the app has no export yet. Revisit when the export exists.
- **A backup feature is a future requirement, not part of this checkpoint** (`docs/PRIVACY.md`).
- **Gemma 4 E2B, Qwen3.5-2B and Qwen3.5-0.8B stay experimental.** None is the production tutor or a default. A decision needs independent ratings by Vietnamese and Taiwan Mandarin reviewers, and a phone test.
