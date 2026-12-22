# Backlog — non-blocking findings

Source: per-task, final and scoped reviews of Phase 0 and Phase 0.1 (2026-12-18). None blocks Phase 1. "Gate" = must be decided before the named work starts. Items already fixed are not listed.

## Gate: Phase 1 import / validator design
- **Table-level DDL is not validated** (CHECK, FOREIGN KEY, which column carries UNIQUE; `sqlite_*` tables) for device packs, and full packs have no schema check at all. Compare normalised table SQL as already done for indexes.
- **Pack manifest is self-attesting** (sha256, no signature); forged `derivedFrom`/`fixture` claims and recomputed-hash edits pass. Phase 1 runtime must not assume child rows are unique (device pack has no UNIQUE guards).
- **Import cost:** `validate_pack` runs `integrity_check` + sha256 on source and staging copy per activation; budget on-device time and ≈2–3× pack size scratch space.
- Re-activating the same id/version with different content is refused (done); a `previous` pack whose directory was deleted still gets recorded (rollback then raises `PackError`); no fsync of copied files before `current.json`; `.staging-*`/`.tmp-*` sweep is single-process only; stray `.tmp-*` after SIGKILL is never swept.
- Raw `OSError`/`sqlite3.Error` from some pack functions (`copytree`, `rename`, `build_pack` before the derive mapping) do not all become `PackError`; define one error contract for Phase 1 callers.

## Dictionary / search (language-dictionary owns)
- Prefix search: `LIKE 'ab%'` cannot use the BINARY index; use a range (`>= 'ab' AND < 'ac'`) or `GLOB`.
- Not indexed: search by gloss text (needs FTS5 or derived key), toneless / space-insensitive pinyin (needs derived keys), browse by level, search by `lemma`; Chinese segmentation not implemented.
- 16 real `pinyin-marked` values still contain tone digits (`qian1wa3`, `Shuāng 11`); tokenisation splits on spaces only.
- English: `en|Headword|pos` identity keeps case, so `March`/`march` are separate lexemes; cross-source matching must handle case. A variant form equal to its lemma is skipped; `E-mail`/`e-mail` give two variants with the same lookup key (harmless).
- 43 Octanove rows (differing-level duplicates) are quarantined pending a level policy.
- Vietnamese glosses (Kaikki-vi or user-owned data), TBCL, Tatoeba: not started; no Taiwan-verified readings.

## Pack format
- Manifest lacks license/attribution fields (DB has them in `source_release`); no list of omitted fields in a device pack (documented in DECISIONS only).
- No CHECK on `script`/`locale`; `locales` in the manifest is not validated.
- A fixture pack can be activated; add an activation policy hook.
- Activated files are not made read-only (DATA_CONTRACT: "mark content DB read-only").
- Device pack bytes embed the writer's SQLite version: byte-identity is per SQLite build; hashes may differ across machines.
- Further size levers if 266 MiB is too heavy on devices: integer row keys / `WITHOUT ROWID` (second schema), dropping `source_record` columns entirely.
- `pack.py` (≈450 lines) and `device.py` (≈250) duplicate some schema knowledge (`AUTO_UNIQUE_TABLES`, `_COPY_ORDER`, expected meta keys) and import each other lazily; split activation/current-pointer code into its own module when next touched. `table_digest` / `logical_dump` interpolate table names (trusted callers).
- `derive_db` records `derivedFrom.sha256` from the validated manifest, not from the bytes actually attached (local race only).

## ETL / adapters
- First-bracket regex in CC-CEDICT lines not discriminated by a fixture; no uppercase-pinyin, NBSP or trailing-blank-line fixtures; invalid UTF-8 fails the build loudly (documented) instead of quarantining.
- `load.py`: `_FORM.replace("INSERT","INSERT OR IGNORE")` hack; release-insert idempotency contract unstated.
- CLI: `--staging` equal to or under `--store` is not refused; fixture mode ignores `--raw`; files in `raw/` not listed in `SHA256SUMS.txt` are ignored; `raw/SHA256SUMS.txt` lists itself with a hash that can never match (skipped).
- Octanove/CEFR-J: "one level per word per scale" is asserted by a real-data test, not enforced by the loader.

## Tests
- No KeyboardInterrupt cleanup test for the VACUUM path; clustering test omits the `lexeme` parent table; one real-gate assertion (user.sqlite bytes unchanged) cannot fail because activation never opens it; gate 2 reads its expected index names from `ADDED_INDEXES`; ANALYZE test only fails by error when removed; integrity-check failure is mocked, not real corruption.
- `test_golden_complete` does not assert that each sample item's params appear in the golden output.
- Full suite takes ≈3.5 min (real-data gates ≈85 s): consider a fast/slow split before the suite grows.

## Evidence still NOT RUN
- Phase 7.1 checklist items still not run: TalkBack (15), a physical device; dark mode and large font only partly checked (see STATUS). The S6 upgrade (step 2) passed on p71d.
- Deferred with reasons (STATUS, "Phase 7.1 final stabilization"): Chinese longest-match segmentation ("說明天"; needs a licensed frequency source); WordNet definitions not matched to the CEFR-J sense ("bat"; needs sense-level mapping or review).
- Unexplained once: `ReactHostImpl.onHostPause` assertion crash on the first launch after a failed upgrade; not reproduced in two later upgrades.
- Pack-version swap now exercised on an emulator (S6 20261218 to 20261219); interrupted-install recovery and a second consecutive swap are still NOT RUN.
- Android device/emulator behaviour, airplane mode, import interruption, cold-cache lookup timings (Phase 1).

## Phase 1 app (found during implementation)
- **Import verification takes ≈ 2 min on an emulator** (JS SHA-256). Options: native hash (an `md5`/chunk-hash field in the manifest plus `File.info({md5:true})`, or a small Expo module), or accept size + header + `quick_check` as the on-device trust level. Measure on a real phone first.
- Import needs ≈ 1.15 × pack size free space, plus the picked file's own copy; no resumable copy.
- Content DB is writable-capable (`query_only` only); no OS-level read-only flag in `expo-sqlite`.
- English CEFR-J entries have levels but no glosses; the result list shows no preview for them (data limitation, not a bug).
- Search is exact-only (see Dictionary/search above); no search history, no clear-search button, no accessibility audit (TalkBack NOT RUN), no dark-mode styling, no Chinese font/locale tuning.
- Saved words store a display snapshot; a "moved/not in current pack" chip is shown but there is no UI to re-link or export.
- The `q/[term]` deep-link route exists for testing; consider restricting it to debug builds.
- Android tooling: `Medium_Phone` AVD is broken on this machine (no .ini/config); `ClaudeTest` AVD (2 GiB data) was created. A fresh clone needs ≈ 10 GB free disk to build.
- Test automation uses `adb` + `uiautomator` scripts kept outside the repo; consider an Maestro/Detox flow if UI tests are wanted.

## From S1 (shell)
- Onboarding does not resume at the step it was killed on (only the finished flag persists).
- Study and Read tabs are placeholders until S3 and S5.
- Home shows no goal ring or streak until S4; the daily goal values are stored but unused until then.
- Dev machine disk is tight (about 1.6 GiB free after build + emulator); `android/app/build/intermediates` was deleted to make room, so the next build is slower.

## From S2 (library and decks)
- S3 must decide what "Remove from saved" does to a word's cards: `card.saved_word_id` references `saved_word(id)` with no cascade, so deleting a saved word that has cards will fail under foreign keys. Proposed: delete the word's cards and review log in one transaction after confirmation, or block with a message.
- Library has no search or filter (by deck, status or text) yet; fine for tens of words, needed for hundreds.
- `reload()` opens a new user DB connection each time (existing since Phase 1) and never closes the old one.
- Deck names are unique case-insensitively for ASCII only (SQLite NOCASE).
- Gradle's dependency cache was wiped externally mid-session (3.9 GB to 0.8 GB), so the offline build failed until it was re-downloaded (authorised downloads). Free disk was 1-2 GiB during builds; the build watchdog threshold is 500 MB.

## From S3 (study)
- Direction is recognition only (word to meaning). No recall/typing/listening modes, no cloze (no sentences or audio in the pack).
- No card suspend/bury UI, no card browser, no per-deck new-card limits, no leech handling, no FSRS parameter optimisation.
- Day boundary is local midnight (no "late-night" rollover hour).
- Cards are one per saved word shared by all its decks; reviewing from any deck advances the same card.
- Daily goal progress and streak (S4) will read `review_log` where `undone_at_utc IS NULL`.
- Disk on the dev machine stayed near 1 GiB free; the emulator needs about 2 GiB, so a watchdog stops it below 400 MB.

## From S4 (Home)
- Goal ring from the mockup replaced by a progress bar; add `react-native-svg` later if the ring is wanted.
- No weekly or history view; streak uses local midnight and does not account for time-zone travel.
- Something outside this work clears `~/.gradle/caches` and the session scratchpad periodically; builds need a one-off dependency re-download (authorised) when that happens.

## From S5 (Reader)
- No .txt import (needs `expo-document-picker`, a new dependency: ask first). Paste only.
- Words are segmented by dictionary longest match, not a real segmenter: ambiguous strings can split differently than a native reader expects. Unknown names and rare words show as plain text.
- English lookup depends on `search()` form matching; inflections not stored as forms (e.g. some irregular verbs) may show "Not in the offline dictionary".
- No highlighting of already-saved words, no reading-position memory, no per-text word statistics.
- Emulator testing of Chinese needs the copy/paste route (`adb` cannot type CJK); no ADB keyboard was installed.

## From the bundled dictionary work
- The pack is stored twice on the phone (compressed in the APK, extracted to app storage; about 475 MiB total). Storing the asset uncompressed and opening it in place would save about 130 MiB of APK but needs a native asset-to-file path; not worth it before a real device measurement.
- Google Play's base-module limit (200 MB) would be hit by this APK size as an app bundle; sideloading is unaffected. Play delivery would need an asset pack.
- Bundled-pack install skips the SHA-256 check (the APK signature and build-time check cover it); manual import still verifies.
- Activation retry (see STATUS) is a workaround for a transient size read; root cause not investigated.
- `npm run` has no script for staging the pack: run `node app/plugins/stagePack.js` after `expo prebuild`, or rely on the config plugin during prebuild. PACK_DIR overrides the source folder.
- Not yet tested: reduced storage first launch, TalkBack, reduce-motion, large-font layouts.

## From the Phase 6.1/6.2 audit (2026-12-19)
- The S5 note "no .txt import (needs `expo-document-picker`)" is out of date: `expo-document-picker` is already a dependency (used for pack import). `.txt` import is scheduled in Phase 8 (Reading and Immersion).
- Device pack drops `raw_metadata_json`, so CEFR-J thematic tags are only in the full pack and `raw/`. Slice A reads them from `raw/`; no pack change needed.
- No index on `level_assignment.level_label` in the device pack (`level_by_lexeme` is on lexeme id only): level browse scans 9,853 rows; measure before asking for an index.
- Octanove 43 quarantined rows still need a level policy (Phase 11).
- `docs/SOURCES.json` TBCL URL and license note corrected 2026-12-19; re-read the pages before any use.
- Credits screen is missing and the Settings attribution sentence does not name Octanove or the CEFR-J terms (Phase 7).
- Not yet verified anywhere: physical device, TalkBack, update over existing data after S6, older-to-newer bundled pack swap, low-storage first launch.

## From slice A
- Three singleton CEFR-J labels are unmapped on purpose; map them only with a source-based reason.
- Threshold "Travel" (120 rows) and "Travel and services vocab" are not in the Transportation theme; slice C decides.
- Candidate lists cover every level A1–B2; slice C narrows to a starter set.

## From slice B
- App installer (`installPack`, `ensureBundledPack`) is dictionary-only: Phase 7 must add a pack kind, a second storage directory and a "no learning pack" fallback.
- Runtime must skip (not show) learning items whose lexeme ref no longer resolves after a dictionary update.
- Version comparison for `dictionaryPack.minPackVersion` is numeric only when both are digit strings, otherwise equality; revisit if pack versions stop being dates.
- Learning schema v2 (text items, exercises, sentence links with licenses) is deferred until Phases 8 and 10.
- No signature on learning packs (same self-attesting limitation as dictionary packs).

## From slice C
- **Human review of `curriculum/en/*.csv`** (475 pending rows) is the gating work for Phase 7 theme content; run `python3 -m etl.cli curriculum --pack processed/phase0-real-device/20261218` to see progress.
- A reviewed-list to learning-pack spec converter (`keep` rows → lesson items with evidence `reviewed`) once at least one theme is reviewed.
- Greetings has no source; needs a licensed or hand-authored phrase source before it can have content.
- English definitions/examples still missing (OEWN CC BY 4.0, Tatoeba): downloads need item-by-item approval.
- Chinese starter list needs a permitted basis (the restricted TOCFL/TBCL lists cannot be used).

## From Phase 7
- **Device pass (NOT RUN):** build an APK, run on emulator and a physical device: onboarding, Discover (EN/ZH), lesson, completion, Home plan, airplane mode, light/dark, TalkBack, large font, restart persistence, update-over-existing-data.
- Learn words from a pasted/imported text (Reader) for both languages; `.txt` import; Library filter; credits/sources screen read from the pack.
- Human review of the 475 starter rows (`docs/reviews/starter-review-checklist.md`, edit `curriculum/en/*.csv`), then a reviewed-list to learning-pack spec converter so the first real theme pack can ship.
- English meanings (Open English WordNet, download needs approval) so English lessons can teach more than spelling; example sentences (Tatoeba, approval); audio/TTS.
- Chinese levels via a permitted route; until then no Chinese level UI.
- App has no UI test harness; screens are only compile/bundle-verified. Consider React Native Testing Library or emulator scripts.
- Learning-pack install UI copy is minimal (Discover empty state); a Settings entry to list/remove packs is not built (`removeLearningPack` exists).

## From Phase 7.1
- **Human review of the 475 starter entries** (`python3 -m etl.cli review-server`), then `curriculum --build-pack`, then stage the pack under `processed/learning-bundled/` and rebuild the APK. Nothing else unblocks guided English themes.
- **Run the 17-step device checklist** (`docs/reviews/device-verification-checklist.md`) on an emulator or phone with at least 3 GB free; none of it ran.
- Re-run the two disk-limited Python tests (`test_gate8_determinism_and_full_unchanged`, `test_real_build_twice_logically_equal`) with at least 3 GB free.
- Unmatched OEWN cases (254 words with a WordNet POS, e.g. compounds spelled differently, derived adverbs) could be mapped by a reviewed alias table; not guessed.
- No Vietnamese glosses, IPA, zhuyin, audio or sentences yet; Chinese has no levels and no lessons (`curriculum/zh/README.md`).
- `app/android/app/build` intermediates were deleted to free disk; the next Gradle build regenerates them (about 1 GB).

## Phase 8 follow-ups (2026-12-19)
- **Content (blocks a content release):** no approved reading passages; choose sources (each download needs approval) or author original passages; a review workflow for reading passages (the existing review tool covers starter vocabulary only; slice A defines `review.status` in the spec but there is no passage review UI).
- Reading-pack management UI (list, remove) and a retry that does not drop to Home after import.
- English irregular inflections (needs a sourced list); Chinese pinyin above text; visible word boundaries between adjacent Chinese words.
- Sentence translations: none stored anywhere yet (Tatoeba is the planned source, needs approval).
- TalkBack check of tappable words inside paragraphs (NOT RUN); physical-device pass; interrupted pack-install recovery test.
- Quiz: no per-question history, spaced re-asking of missed questions, or vocabulary-question → card link.

## Phase 8 closure follow-ups (2026-12-19)
- **Content blockers:** no passage is approved. Needs a Traditional Chinese (Taiwan) reviewer and a Vietnamese reviewer; the owner must set the licence of original content (then `redistributable` can become true and a reviewed pack can be bundled).
- Draft improvements: `explanationVi`, grammar references, example sentences beyond the passage's own sentences, audio/transcript references (pack schema v2 together with Phase 9).
- Review tool: no per-question "approve/reject" granularity (facet level only); no diff view; no reviewer-assignment; vocabulary candidate picking is by `pos`/`hint` in the draft file, not a dropdown.
- Library rows do not yet show an "unreviewed" tag (the passage screen does).
- `sweepInterrupted` and the interrupted-install path are not covered by an automated or device test (needs a debuggable build or an injectable file layer).
- Watch item: RN `onHostPause` assertion (see STATUS); retest on a physical device.


## Phase 9 follow-ups (2026-12-20)
- **Content blockers (unchanged):** no passage is approved; no *recorded* audio exists (production audio must be recorded and reviewed, with a licence the owner sets). TTS preview audio cannot ship.
- **Device checks NOT RUN:** physical phone (voice quality, microphone hardware, audio focus with other apps, Bluetooth), TalkBack on the player/dictation/shadowing screens, and a real second TTS engine. Only the emulator (Google TTS) was exercised.
- zh-TW voice status read "listed but not downloaded yet" on first query on the emulator and "working offline" a moment later (engine initialising); the screen has *Check again*, but the first read could be re-polled automatically.
- TTS pause = stop (resume re-speaks the sentence); no word timing. A recorded-audio pack removes both limits (sentence files) but word-level sync would still need reviewed timing data.
- Passage-level audio clips are stored but unused (no verified boundaries); revisit with reviewed timings.
- Dictation: Chinese per-character diff lists every character of a wholly-missing sentence (noisy); consider collapsing runs. English homophones are not detected; no spelling hints.
- Shadowing: no waveform, no side-by-side; no export of recordings (deliberate).
- Audio pack management UI (list/remove) not built; `removeAudioPack` exists. No audio-cache size limit (cache folder is OS-managed and cleared by `clearAudioCache`).
- Interrupted *audio* pack install uses the same tested planner; a device run is still NOT RUN (APK not debuggable).
- Watch item (kept): RN `onHostPause` assertion; not reproduced in Phase 9 lifecycle runs either.

## Phase 10 follow-ups (2026-12-20)
- **Content blockers:** 30 of 30 grammar lessons are pending; reviewers are needed for Vietnamese explanations and zh-TW usage notes (reviewer questions per lesson are in `docs/CONTENT_REVIEW.md`, Grammar review). Several answer keys are deliberately strict and need a reviewer decision: zh 地/得 vs everyday 的, 不 vs 沒 for past events, 多少 vs 幾, 是 before adjectives; English present-perfect "just/recently" nuance omitted; conditionals were/was. No production grammar pack can be built until lessons are approved. Licence is the owner's decision.
- **Device checks NOT RUN:** physical phone, TalkBack on the lesson/exercise/notebook/plan screens (tap-to-pair matching and tap-to-order are the places to check), dark-mode review, long sessions.
- Matching with 6 pairs needs scrolling between the two columns on a small screen; a drag or side-by-side layout is a later improvement.
- Exercise answer keys must list every accepted alternative; there is no fuzzy or semantic acceptance by design (a reviewer-approved alternatives list is the fix).
- Grammar review lessons use a fixed mixed set (recall + application first); a smarter selection by weak items is Phase 12.
- Mistake retry for a reading item points back to the passage quiz (it does not replay inside the notebook). Dictation retry opens the dictation screen for the passage, not the single sentence.
- No UI to list/remove grammar packs (`removeGrammarPack` exists), same as audio packs. `resetGrammar` is not yet wired to a Settings control.
- Reading and audio installs still use `File.move`; the grammar install uses copy-and-verify because a move lost the database file on the emulator once. Worth aligning (low risk: the reading/audio installs worked on the same emulator).
- The plan counts "done today" from `study_session` rows (grammar/reading/listening/dictation/mistakes/lesson); flashcard progress comes from review counts. A very short activity (<3 s) is not recorded.
- Phase 12 (adaptive learning, placement, AI features) is not started; `learnerContext.ts` is the only preparation.

## Phase 11 follow-ups (2026-12-21)
- **Content blockers:** 10 of 10 units pending. Flagged for the reviewer: en `en-first-day-at-school`, `en-weekend-plans`, `en-at-the-doctor` fit their unit only loosely; en model sentences were not tested against the unit grammar ("would like" is taught nowhere); study times are untimed. zh `zh-night-market` and `zh-mrt` fit loosely; the 您/你 note, 禮拜/星期, 二/兩, dropping 的 in 我媽媽, 元 and 搭/騎 need a native check; the unit-5 local note describes 捷運 loosely. All Vietnamese text needs a native read.
- Expansion to 20 units, 1,000 words, 40 grammar, 60 reading, 60 listening, 2,000 sentences, 500 exercises and 20 assessments per language is not started.
- Device checks NOT RUN: physical phone, TalkBack on path/unit/goals/packs, extended session, airplane mode, interrupted install, unit check re-take, rewrite exercise type, a 6-pair match, confirming the grammar reset, reading-question retry from the notebook.
- Dark mode was checked for the path, settings and the reset dialog only.
- No migration tooling for a user DB downgrade (not needed: migrations are additive).
- Audio packs still have no cache size limit.
- Placement, adaptive selection and any AI feature are Phase 12; `learnerContext.ts` v2 is the only preparation.

## Phase 12.1 follow-ups (2026-12-22)
- **Before any AI feature:** measure Gemma 4 E2B on a physical phone (speed, memory, heat, battery). Link an engine in a separate build.
- 10 of 25 accepted Gemma answers had a content problem that the checks missed. A Vietnamese reader and a Taiwan reader should rate a larger set before learners see explanations.
- Grammar questions typed in Chinese get Chinese answers and are refused; test Vietnamese questions.
- Very short explanation fields pass (one answer was only "Động từ "); add minimum lengths and measure again.
- The benchmark runs each case once; add repeats before comparing close models. The lower 0.8B score on the Android emulator was not investigated.
- Ollama is supported by its API but was not tested. Android 17 may require ACCESS_LOCAL_NETWORK for home servers once the app targets it (it targets 36 now).
- Report the `content://` descriptor problem to Expo.
- In the Hermes release build, `{ items: (await ...).flatMap(...), missing: [] }` gave `items` = undefined, although the bundled JavaScript was correct. Rewritten in `ai.tsx`; a compiler fault is suspected, not proven. Node tests cannot see this, so run new async screens in a release build.
- An external cleaner on the build Mac emptied `~/.gradle/caches` and the temporary folder twice on 2026-12-22, so a build had to download its dependencies again. Offline builds fail after that happens.

## Before Phase 12.2 (2026-12-22)
- Run the phone test; find two Vietnamese readers and at least one Taiwan reader.
- **Backup controlled by the owner** (manual export and import, optional password, integrity, versions, safe restore, conflicts): requirements in `docs/PRIVACY.md`. Until it exists, losing the phone means losing the learning history.
- Extend a category to about 60 answers before claiming an error rate below 5%.
- The bench scripts (`ai-bench`, `ai-eval`) share `ai-server.mjs` now; checked with a real model on 2026-12-22.
- Explanations that stop in the middle of a sentence are accepted (held-out zu2 and zu3). Add a check for unfinished text; tune it on `cases.json`, not on the held-out set.
- Consider refusing AI explanations for words that are not in the dictionary, instead of only warning: all four made-up words got an invented meaning.
- Chinese grammar is the weakest area (2 of 8 accepted). Leave it out of the first 12.2 slice unless reviewed references fix it.
- A download button for packs (GitHub Releases, Drive or similar) was discussed and is not approved; it needs INTERNET permission, so a separate decision.
