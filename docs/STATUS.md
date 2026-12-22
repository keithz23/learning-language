# Status

**Phase 12.1 (optional AI foundation) implemented 2026-12-22 on top of the Phase 11 closure checkpoint `105dadc`, committed as `e60887b`; evaluation checkpoint `b36e35a`. All pushed to `origin/main` on 2026-12-22. Phase 12.2 is not started.** Details, measurements and limits: `docs/AI.md`.

Note: the older sections below are records from the day they were written. Where they say "uncommitted" or "not pushed", that work has since been committed and pushed.

## Evaluation checkpoint and backup privacy (2026-12-22, commit `b36e35a`, pushed)
- **Android cloud backup is off in every build type.** Policy, limits and the requirements for a future owner-controlled backup: `docs/PRIVACY.md`. The backup feature is not implemented.
- Verified on the emulator (Android API 37) with Android's local test transport and the app started: the old build was accepted for cloud backup (it then failed on the size limit); the new build answers "Backup is not allowed". Phone-to-phone transfer is still accepted. Installing over the old build kept the setup and all 4 packs.
- NOT RUN: Android 11 or older, a physical phone, a real Google account, a real phone-to-phone transfer.
- **All three models stay experimental**; none is the tutor or the default. Phase 12.2 is not started.

## Phase 12.2 readiness (2026-12-22, not a start of Phase 12.2)
| Item | State |
|---|---|
| Phone test procedure and script | DONE; tried on the emulator with a fake engine |
| **Physical phone results** | **NOT RUN**: no phone connected |
| Held-out set (80 cases), rubric, blind sheets, scoring | DONE |
| Model answers on the held-out set | DONE on the Mac: Gemma 4 E2B 64/80 accepted, Qwen3.5-2B 61/80, Qwen3.5-0.8B 45/80. An AI reading flagged 11 of Gemma's 64 as probably false; this is not a rating |
| Blind rating sheet | DONE: 170 answers, outside git |
| **Human ratings** | **MISSING**: Vietnamese and Taiwan readers needed; they also confirm the reference notes |
| Scope proposal | DONE: `docs/roadmap/phase-12.2-scope.md` |

- **Engineering readiness:** the foundation is ready; an engine inside the app and phone figures are missing.
- **Educational readiness: NOT READY.** The first reading found false teaching in the best model, mostly in Chinese and for unknown words.
- Procedure and rubric: `docs/AI_EVALUATION.md`.

## Easier import (2026-12-22)
- **One file:** Content packs > Import a pack accepts one `.zip` with all packs and installs them in the right order. The old way (manifest.json plus .sqlite) still works.
- **Preview build:** a separate app, "Learning Language (preview)", with the four UNREVIEWED draft packs built in. For the owner's own testing only; do not distribute.
- Checks: `tsc` clean; `npm test` 298 pass; Python 550 pass; emulator steps 87-94. Physical phone NOT RUN.

| APK in `dist/` (debug-signed) | Bytes | SHA-256 | INTERNET | Draft packs |
|---|---|---|---|---|
| `learning-language-p12c-default-debugsigned.apk` | 184,582,438 | `d62960a8d50e54d9a2a93f49c729eda0fc7227bec2d65114233ea9272f04c11e` | no | no |
| `learning-language-p12c-preview-debugsigned.apk` | 193,436,152 | `5a6d91857feec92adbef7d020139afcf592e1020b60c7f35c618e71d63b1256f` | no | yes |
| `learning-language-p12c-aiNetwork-debugsigned.apk` | 184,582,522 | `d1608a7cdf4606480164b5f5a6955cfb58cc5817b8c5a5804a1c1b93644c07e4` | yes | no |

The AI network APK was built and inspected, not installed. Import steps 87-91 were run on the build just before backup was turned off (p12b); steps 92-94 on these files.

## Phase 12.1 - Optional AI foundation (slices A-H)
| Slice | Result |
|---|---|
| A architecture, model and runtime survey | DONE: `docs/AI.md`; three models measured |
| B providers | DONE: disabled (default), mock, device interface, local server; cloud adapter tested with a fake server only |
| C context and grounding | DONE: exact lookup by id or headword, allow-list per task, trust labels, preview of the exact text |
| D task contracts | DONE: 8 tasks, strict shape, language and answer-key checks |
| E model management, local inference | Import, cancel, remove and recovery DONE. llama.cpp ran natively inside the Android emulator as a separate program. **The app has no built-in engine yet** |
| F limits, cache, privacy | DONE: timeout, cancel, daily limit, cache, separate `ai.sqlite`, clear button |
| G diagnostics screen | DONE: Settings > AI settings and diagnostics |
| H benchmark, regression, APKs | DONE except physical devices |

### Evidence
- `tsc` clean; `npm test` 286 pass (26 new); Python 547 pass.
- Default APK `dist/learning-language-p12a-debugsigned.apk`: 184,571,398 bytes, SHA-256 `ea0b4245cda24519f2c1673225206f59e86afe0c2ba49c98fb9b328f7b8e1265`, no INTERNET, no model weights.
- AI network APK `dist/learning-language-p12a-ainetwork-debugsigned.apk`: 184,571,482 bytes, SHA-256 `9c19c5bcc27dd9d87953a5530ffd6ea49cab18d4ec13b200423d748a644a5109`, INTERNET, separate application id.
- Both are debug-signed (certificate `fac61745...`).
- The network steps (76-80) were run on the builds before the last screen fixes; the final AI network APK was built and checked but not installed again.
- Emulator steps 74-85 in `docs/reviews/device-verification-checklist.md`.
- Phase 11 follow-ups on the emulator: Undo mark, removing a pack that others need, and missing references all PASS.
- NOT RUN: physical phone, MacBook Air M1, TalkBack, battery and heat, extended session, Ollama, any cloud service.

### Release readiness
- **Engineering:** ready for review. On-device AI is not usable yet.
- **Content:** NOT ready, unchanged: 0 lessons approved.

**Phase 10 (grammar, exercises, structured learning) implemented 2026-12-19/20 on top of the Phase 9 checkpoint `bde8753`; committed as `ec822c0`, since pushed. APK of that phase: `dist/learning-language-p10-debugsigned.apk`; labelled preview content: `dist/phase10-grammar-preview/` (+ the existing reading/audio previews).**

**Phase 11 (structured curriculum, learning paths, pack management) implemented 2026-12-19/21 on top of the local Phase 10 checkpoint `ec822c0`; committed as `a65e740` and pushed on 2026-12-21; closed by a follow-up checkpoint (import fixes below).** Latest APK: `dist/learning-language-p11-debugsigned.apk`. Details: `docs/CURRICULUM.md`.

## Phase 11 - Curriculum, Learning Paths, Content Packs (slices A-H)
| Slice | Result |
|---|---|
| A schema, builder, validator | DONE: `curriculum.sqlite` pack kind (schema v1), `etl/units.py`, `etl units validate/resolve/coverage/build/check-pack`; cross-checks against the grammar, reading and dictionary packs; production build refuses anything not fully approved |
| B path and unit navigation | DONE: Study > Learning path, unit screen, continue card, prerequisites, weak concepts, skip-unit confirm, guided speaking/writing tasks |
| C goals and Path Engine v1 | DONE: minutes, priorities (no fixed 60/40), pause, target date, path on/off; Daily Plan v3 with unit activities |
| D unit activities and assessments | DONE: reuse vocab lesson, grammar lesson, reading, listening, dictation and the exercise engine; unit check; completed is not passed is not mastery |
| E pack management and install safety | DONE: one copy-only installer with recovery for all five kinds; Content packs screen; replace, remove older versions, safe remove |
| F initial content | DONE as drafts: 5 units en + 5 units zh-TW; **0 approved** |
| G review and quality | DONE: `/curriculum` page and `/api/cu/*` in the review server, seven hash-bound facets, reference-integrity view |
| H tests, APK, emulator | DONE except physical device and TalkBack (NOT RUN) |
| Phase 10 follow-ups | grammar reset with confirm, two-column matching, direct retry of a reading question, ambiguous contractions no longer equated ('s, 'd), exercise types and zh lesson checked on the emulator |
| Phase 12 groundwork | `learnerContext.ts` v2 |

### Closure: pack import showed nothing on a real phone (2026-12-21)
- **Reproduced on the emulator:** after an install `reload()` replaced the whole navigator with the set-up screen, which sent the user to Home and discarded the "Installed" message. Reloads of a ready app now refresh in place.
- **Suspected on the phone, not confirmed there:** the `expo-file-system` picker asks for a persistable grant and reports every failure as "cancelled". All import screens now use `expo-document-picker` through `app/src/lib/packPick.ts` (cache copy, removed afterwards) and always show a message.
- Emulator: replacing the curriculum pack stays on Content packs and shows the result. The automatic scroll to the message was not re-checked. Physical phone: NOT RUN.
- APK after these fixes: 184,438,854 bytes, SHA-256 `fdc81b874e32cde6733cc378646a96b18df7d0dff51d68a8c7d45a2afeee7a03` (the figures below are for the build before them).

### Evidence
- `npm test` 260 pass; `tsc --noEmit` clean; Python suite 547 OK (17 curriculum tests incl. review routes); `units validate` 10 units, 0 problems; reading preview manifest sha unchanged (`c835fb37...`).
- Preview packs: `dist/phase11-curriculum-preview` (10 units, 84 activities, 126 words), `dist/phase11-grammar-preview` (rebuilt: contracted answer variants; 30 concepts, 256 exercises). Both fixture, never bundled.
- APK `dist/learning-language-p11-debugsigned.apk`, 184,433,354 bytes, SHA-256 `9b65b0cc09761f40e077780512ca7773d9e341d7819ffe013d10621238e5483f`, debug-signed (v2), permissions RECORD_AUDIO only, no INTERNET, no curriculum/grammar/reading packs inside.
- Emulator: see `docs/reviews/device-verification-checklist.md` rows 63-73.
- NOT RUN: physical device, TalkBack, extended session, airplane mode, interrupted install on device, re-take of a unit check, the rewrite exercise type on device.

### Release readiness
- **Engineering:** ready for review (uncommitted).
- **Content:** NOT ready. 10 of 10 units and 30 of 30 grammar lessons are pending; a Vietnamese reader and a Taiwan Mandarin reader are needed (questions in `docs/CONTENT_REVIEW.md`).

## Phase 10 - Grammar, Exercises & Structured Learning (2026-12-19/20, slices A-H)
Details: `docs/GRAMMAR.md`, `docs/EXERCISES.md`, `docs/PLAN_AND_MISTAKES.md`; decisions in DECISIONS; follow-ups in BACKLOG; device steps 51-62 in `docs/reviews/device-verification-checklist.md`.

### Feature matrix
| Slice | Result |
|---|---|
| A schema, curriculum, builder, validator | DONE: `grammar.sqlite` pack kind (schema v1), `etl/grammar.py`, `etl grammar validate/resolve/coverage/build/check-pack`; 30 drafts (15 en, 15 zh-TW); the six-facet hash-bound review in the existing review tool (`/grammar`) |
| B grammar library + lesson UI | DONE: Study > Grammar (library with mastery, level label, UNREVIEWED tag, prerequisites, next lesson, due reviews, pack import); lesson = Context > Explanation > Guided > Recall > Application > Review; related vocabulary opens the dictionary; related passages open Read/Listen |
| C exercise engine | DONE: 8 types, deterministic, multiple valid answers, documented normalization, self-assessment for open writing (never counts toward mastery) |
| D Mistake Notebook | DONE: read model over grammar/reading/dictation/flashcard attempts, filters, repeated, retry, lesson link, lookup, dismiss/restore; one tiny extra table |
| E mastery + scheduling | DONE: 5 levels, separate grammar FSRS state (same algorithm/version, whole-day), lesson completion is not mastery |
| F Daily Plan v2 | DONE: rule-based, reasons, short/normal/extended, focus, language priority, no accumulation, Home card + settings |
| G draft content + review tooling | DONE: 30 pending drafts, preview pack (30 concepts, 256 exercises), review page, validators; **0 approved** |
| H tests, APK, emulator | DONE except physical device and TalkBack (NOT RUN) |
| Reading quiz | answers now also go to the shared attempt history, so reading mistakes reach the notebook |
| Future AI compatibility | `learnerContext.ts` (versioned local snapshot, no model, no network); documented in GRAMMAR.md |

### Evidence (see the final report for details)
- `npm test` 226 pass (incl. 15 engine, 13 progress, 5 pack, 8+3 plan, 1 learner-context tests); `tsc --noEmit` clean; Python suite 530 OK (23 grammar tests); `grammar validate` 30 drafts, 0 problems; the preview reading pack hashes are unchanged (manifest `c835fb37...`, reading.sqlite `3da098f5...`); all 13 draft passage refs exist in the reading preview pack.
- APK `dist/learning-language-p10-debugsigned.apk`, 184,312,870 bytes, SHA-256 `dbbcc8ce1261d8e387a3a7914b566b2d50ca3e4fec13d8aea895e65d44963697`, debug-signed (v2), permissions: RECORD_AUDIO only, **no INTERNET**.
- Emulator (`ClaudeTest`, Android, not a physical device): preview pack imported via the file picker; EN and zh-TW lessons render; MCQ, match, fill, error-fix, ordering, construct (self-assessed) exercised; wrong answers recorded; lesson finished with "Needs review" and a next-review date; mistakes listed in the notebook and retried from the pack; progress and plan survived an app restart; a lesson opened in airplane mode.
- NOT RUN: physical device, TalkBack, long-session performance, dark-mode visual review of the new screens.

### Release readiness
- **Engineering:** ready for your review (uncommitted). Known engineering limits are in BACKLOG "Phase 10 follow-ups".
- **Content:** NOT ready. Nothing is approved (30 of 30 pending), so no production grammar pack can be built; reviewers are needed for Vietnamese and zh-TW; the licence is the owner's decision; macOS-generated audio stays preview-only.

## Phase 9 — Listening, Dictation & Pronunciation (2026-12-20, slices A–G)
Details: `docs/LISTENING.md` (provider, limits, privacy), `docs/DICTATION.md`, `docs/AUDIO_PACKS.md`; decisions in DECISIONS; follow-ups in BACKLOG; device steps 37–50.

### Feature completion matrix
| Slice | Result |
|---|---|
| A audio provider, platform TTS | DONE: local Kotlin module (TTS/MediaPlayer/MediaRecorder), voice policy (en-US>en-GB; zh-TW only), voice status + Test voice + Check again in Settings |
| B listening library | DONE: Read/Listen toggle on the Read tab, language/topic/level filters, continue + recently played, per-language progress, UNREVIEWED tags, spoken-time estimate, audio-pack availability line |
| C player and transcript | DONE: play/pause/stop/prev/next/replay, 0.6–1.5×, repeat sentence, A–B, continuous or one sentence, show/hide transcript, sentence highlight, long-press a sentence to play from it, tap-to-lookup + save into FSRS, position persisted |
| D dictation | DONE: listen-only, replay, type, reveal, missing/wrong/extra report, accuracy, attempt history, retry missed, focus words to the dictionary; rules documented; zh per character, no silent simplified |
| E shadowing | DONE: reference playback, record on tap (permission only then), indicator, playback, delete one/all, history; no scores |
| F audio pack + review | DONE: `audio.sqlite` v1, builder, validator, CLI (`audio register/validate/coverage/build/check-pack`), review-server `/audio`, app installer + playback of clips; production = approved recorded only |
| G analytics, regression, APK | DONE except device: Home Listening card, Read-tab summary, `sweepInterrupted` planner tested, install guard, regression green, APK built, emulator run |

### Verification (this machine, 2026-12-20)
- `npm test` 181/181 pass; `tsc --noEmit` clean; Python suite 507 tests OK (includes 20 new audio-pack tests).
- Kotlin module compiled; release APK `dist/learning-language-p9a-debugsigned.apk`: 184,177,398 bytes (175.6 MiB, under the 210 MiB target), SHA-256 `3508fab02676c5860af5b9fab5ac056683b57edd3eb10c42c689972a81dce25a`, debug-signed (v2, CN=Android Debug), permissions: **RECORD_AUDIO only, no INTERNET**.
- Rebuilt Phase 8 preview pack re-verified unchanged: manifest `c835fb37…05c2b`, reading.sqlite `3da098f5…658ff`.
- PREVIEW audio pack (macOS `say` Samantha/Meijia, 91 clips, 10.5 MB, fixture, refs checked against the reading preview pack) installs and plays on the emulator.
- Emulator (Google TTS, API arm64 AVD): library, listen, offline TTS with airplane mode ON, zh-TW voice, dictation, permission deny/allow, recording, playback, background-stops-recording, restart persistence, audio-pack import: PASS (see checklist 37–50). Found and fixed on the way: stale-token crash on first open, background-stopped recording not saved, stale "playing" icon after recording.

### Remaining blockers
- **Engineering:** none known on the emulator. NOT RUN: physical device, TalkBack, Bluetooth/audio-focus with other apps, a second TTS engine, on-device delete taps, interrupted-install device run.
- **Content release:** unchanged and now larger: no passage approved (zh-TW and Vietnamese reviewers needed); no *recorded* audio exists, and only recorded+reviewed audio may enter a production pack (TTS output is preview only); the owner must set the licence of original content and recordings.
- **Phase 10 readiness:** engineering ready to start (nothing in Phase 9 blocks it); not started, awaiting your decision. Content-release readiness: NOT ready.

**Phase 8 closed 2026-12-19 (local checkpoint commit, not pushed). Content track established: 20 draft passages, all pending review. Latest APK for device testing: `dist/learning-language-p8b-debugsigned.apk` + sideload pack `dist/phase8-draft-preview/`.**

**Phase 8 (reading and immersion) implemented, uncommitted, awaiting your review; see the Phase 8 section first.**

**Phase 0–6.2 A–C are committed (latest `aff10f8`, unpushed). Uncommitted: Phase 7 and Phase 7.1 (text learning, credits, review tool, starter-pack pipeline, English definitions from Open English WordNet, bundled learning-pack support, new APK). Phase 7 is NOT complete: no starter content is approved. Final stabilization (p71d) fixed a P1 upgrade defect and the 4 open observations are resolved or deferred with reasons (see "Phase 7.1 final stabilization"). Content release is blocked on human review of the 475 starter entries.** See the "Phase 7.1" section.

## Phase 8 closure and content track (2026-12-19)
### Crash investigation
- `java.lang.AssertionError: Pausing an activity that is not the current activity` in `ReactHostImpl.onHostPause` (Phase 7.1 S6 upgrade test and logcat 11:15): thrown inside React Native 0.85 / Expo lifecycle glue (`ReactHostImpl.kt:283` via `ReactActivityDelegateWrapper`), with no project frame in the stack. It occurred during `adb install -r` / `am start` while the emulator itself was unstable (the same crash buffer shows `com.android.phone` DeadSystemException at 11:05 and a Bluetooth SIGABRT at 11:07). **Not reproduced**: 16 home/relaunch cycles, 3 task-switch/back cycles and 2 reinstalls with immediate relaunch gave no crash. Classified framework/emulator-lifecycle race, not an application defect; no fix possible in project code; kept as a watch item (BACKLOG). The phone/Bluetooth entries are Android system processes, not the app.
- Reading-position persistence with a passage longer than one screen (40+ paragraphs): scrolled to ≈paragraph 10, left, force-stopped and relaunched: library showed "Continue reading … 18% read"; reopening resumed at paragraph 9. PASS.
- Interrupted pack install: a real kill-during-copy could not be driven on the emulator (the APK is not debuggable, so `run-as` cannot create a half-installed folder). Found and fixed by inspection a gap: `.tmp-*` staging folders from a killed install were never cleaned. New `sweepInterrupted()` (reading and learning pack loaders) deletes `.tmp-*` folders and version folders without a manifest (the manifest is written last) at every launch. Device simulation of the interrupted state **NOT RUN**; the sweep is untested glue code (reviewed only).

### Regression after the changes
App `npm test` 145/145, `tsc` clean; Python full suite 487 tests OK (231 s) including 15 new content-track tests.

### Content track
- `etl/content.py` + `curriculum/reading/<lang>/*.json`: reviewable drafts with per-facet review (text, translation, vocab, questions, labels, source), generation provenance, vocabulary resolution against the dictionary, assembly into the existing reading pack. CLI `content validate|resolve|coverage|build`. Review tool: `review-server` now also serves `/reading` (edit, approve, reject, request correction; edits reset the touched facet). Procedure: `docs/CONTENT_REVIEW.md`.
- **Draft coverage: 10 English + 10 Traditional Chinese beginner passages (91 sentences, 80 questions, 102 vocabulary references, all resolved to dictionary lexemes), daily-life topics, Vietnamese translation of every sentence. Approved: 0.** Authored by an AI assistant; nobody has checked naturalness, the Vietnamese or answer keys.
- Device test build: `content build --preview` makes a labelled fixture pack (refused by `--require-real` and by the app's bundling gate), kept OUT of the APK and sideloaded; the app shows "UNREVIEWED DRAFT" on every such passage and translation.

## Phase 8 — Advanced Reading & Immersion (2026-12-19, slices A–F implemented, uncommitted; baseline `e3468dd`; physical device NOT RUN)
Phase 7.1 checkpoint was committed as `e3468dd` (not pushed). Phase 8 changes are uncommitted and not pushed. **Latest APK: `dist/learning-language-p8a-debugsigned.apk`** (184,011,830 B, sha256 `7be6fca05cdfaf11a1a42f7de1e09602b1434379daaa21e595758cb11f74e744`, Android Debug certificate `fac61745…3b9c` (not a release signature), only the internal `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`, no INTERNET, arm64-v8a, bundled dictionary `phase0-real` 20261219, no reading or learning packs bundled). `p71c` still has the upgrade defect; `p71d` is superseded.

### Feature completion matrix
| Requirement | State | Evidence |
|---|---|---|
| Reading pack kind, builder, validator (A) | Done | `etl/reading.py`, `data/schema/reading.sql`, CLI `build-reading` / `validate-reading`; 20 Python tests; refs checked against the real 20261219 dictionary |
| Pending content cannot enter a pack | Done | builder refuses any status but `approved`; schema `CHECK review_status='approved'`; app re-checks at open; tests |
| Library: both languages, built-in + imported, topics, difficulty labels, reading time, progress, recent, bookmarks, continue (B) | Done, emulator-verified with a synthetic fixture pack | `library.ts`, `readingState.ts`, `(tabs)/read.tsx`; user schema v6 |
| Level labels: curated never posed as official | Done | `reading-curated` → "Reading (curated) A1"; official-looking scale without a source release is refused by the builder |
| Tap-to-lookup, multiple senses, save, mark known, add to review (C) | Done, emulator-verified | `LookupSheet.tsx`; saving adds to the Saved deck (existing FSRS); "known" suspends the card, never deletes history |
| English inflections | Partial, honest | the dictionary has no English inflection table; rule-based base-form guesses (`morphology.ts`) are labelled as guesses, used for lookup and colouring only. Irregular forms (went, children) are NOT handled |
| Chinese segmentation | Done, tested | longest match against the dictionary; non-matching Han characters are "not in dictionary"; known limitation: "說明天" splits greedily (no frequency data), adjacent underlined words show no visible boundary |
| Pinyin | Shown in the lookup sheet where the dictionary has it; not shown above the text |
| Sentence selection | Done (long-press), translation shown only if the pack stores a source/reviewed one |
| Font size, line spacing, light/dark, highlight off | Done (`readerPrefs.ts`); dark mode checked on emulator |
| Vocabulary states unknown/saved/learning/known/not-in-dictionary, per language | Done, emulator-verified | `vocabState.ts` reads `saved_word`, `card`, `review_log`; no second engine |
| Reading position survives restart | Done, emulator-verified (finished state persisted across app restart) |
| Comprehension: mcq, true/false, vocabulary in context, cloze, explanations, score (E) | Done, emulator-verified | `exercises.ts`, `quiz/[id].tsx`, `quiz_result` (user schema v7) |
| Analytics: completed, time, progress, discovered, saved, accuracy, per language (D) | Done, shown on Home | `readingStats.ts` over `reading_state`, `study_session` (activity `reading`), `quiz_result`, `reading_event`; no new analytics store |
| Offline | Verified on emulator in airplane mode (library, English and Chinese lookup, quiz) |
| Imported text still supported | Yes; same reader, sentence split and progress |
| Existing dictionary / lessons / review / FSRS | Not regressed: app 145/145, Python 472/472; S5→S7 user data migrated in place on the emulator (saved word, review, goal, streak, imported text all present) |
| Dataset / device checks | Physical device, TalkBack, interrupted-install recovery NOT RUN |

### Defect found and fixed on the emulator
Importing a pack file left no `manifest.json` in the final folder (moved files went missing), so the pack was skipped with "FileSystemFile.textSync … ENOENT". Fixed in `readingPacks.ts` **and `learningPacks.ts`** (the learning-pack importer had the same code and had never run on a device): the manifest is now written in place, and a folder left without a manifest is cleaned up on the next import. Re-verified.

### Reading content coverage, dataset and licensing
- **No real reading content exists. Production reading packs: 0. Approved passages: 0.** The only passages are three SYNTHETIC fixture passages written for tests (`tests/fixtures/reading/fixture-reading-spec.json`, fixture pack refused by the bundling gate, never in the APK).
- Sources investigated (web search only; nothing downloaded; licences must be read on the original pages): adapted Sherlock Holmes stories at B1 (public-domain originals; the adaptation site's terms unchecked), an adapted *A Christmas Carol* at A2 (CC BY-NC-SA: non-commercial and share-alike, so not bundleable without a decision), Du Chinese / That's Mandarin open texts (CC BY-NC-SA 4.0, text only, simplified/traditional unclear), Linguapress (no licence found), UniversalCEFR (research collection; per-dataset terms). **No clearly redistributable Traditional Chinese graded source was found.** Public-domain originals (Project Gutenberg, Wikisource) are candidates but are not graded; a person would have to select, level and review them.
- Next content step needs your decision: which source(s) to download (each download needs approval), or to author original passages, or user-supplied local packs (non-redistributable).

### Tests
App `npm test` 145/145, `tsc --noEmit` clean; Python full suite 472 tests OK (225 s); related reading-pack tests 20. APK built offline with Gradle.

### Remaining limitations
Sentence and word UI uses nested `Text` (TalkBack behaviour NOT RUN); adjacent unknown Chinese words are not visually separated; after importing a reading pack the app reloads and lands on Home; Chinese pinyin is not shown above the text; one-time Android `onHostPause` crash from the S6 upgrade test (Phase 7.1) still unexplained; reading-pack delete/management UI does not exist yet (the files can be removed by clearing app data).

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

## Phase 7.1 final stabilization (2026-12-19, uncommitted fixes on top of `e7fb612`)

**New P1 defect found by the S6 upgrade check, fixed.** Upgrading an APK S6 install (dictionary 20261218) to p71c left Home without its goal/plan cards and Library stuck on "Loading…", and after a restart the app showed "Dictionary setup failed: ... activation failed verification". Root cause, three links: (1) `installPack` wrote the new pointer with `File.move` onto the existing `current.json`, which does not replace an existing file on Android, so the pointer kept naming 20261218; (2) `installPack` only checked that *some* pack was active, so it reported success; (3) `ensureBundledPackOnce` then deleted every version directory except the new one, i.e. the old pack the pointer still named, leaving an empty dictionary. User data was never touched. Fix (`packs.ts`, `logic.ts`): overwrite the pointer in place, require the active pack to be the one just installed, and delete old versions only through `staleVersionsToDelete` (never unless the pointer names the new version). Regression test: `logic.test.ts` (`staleVersionsToDelete`). Verified end to end on the emulator (below). Pack-version swap was never exercised on a device before this (see the old BACKLOG note), which is why it surfaced only now.

**The four open observations**

| # | Observation | Root cause | Severity | Resolution |
|---|---|---|---|---|
| 1 | Bottom tab labels cut at 2.0x font ("Searc…") | five labels share one row and scaled with system font | P3 (accessibility polish) | Fixed: `tabBarAllowFontScaling: false` (labels stay 12 pt; icons and screens still scale). Re-checked on the emulator at 2.0x: all five labels complete. Trade-off: tab labels no longer grow with the system font |
| 2 | "說明天" splits as 說明 + 天 | longest-match segmentation from a dictionary with no frequency data; 說+明天 is equally valid and the dictionary cannot prefer one | P3 | **Deferred, not fixed.** Any rule choosing between them would be a guess without frequency or context data. Tokens are individually tappable; no Chinese lesson depends on segmentation. Revisit with a licensed frequency source |
| 3 | First WordNet sense can differ from the CEFR-J sense ("bat" shows the animal) | CEFR-J has no sense ids; OEWN 2026 has no sense-frequency counts (0 `<Count>` elements); senses are stored in WordNet order | P2 (content accuracy) | Mitigated, not solved: lesson preview and Credits now say definitions are WordNet senses in WordNet order and are not matched to the CEFR-J sense. Proper fix needs a sense-level mapping (human review or a licensed mapping); backlog |
| 4 | Gap above the definition on the recall card | empty phonetics line rendered as blank text | P3 | Fixed (`lesson.tsx`): line is shown only when readings exist. Visual re-check not repeated |

**Regression results (this run)**

| Check | Result |
|---|---|
| App `npm test` / `tsc --noEmit` | PASS 110 / PASS |
| `test_gate8_determinism_and_full_unchanged` (disk-limited earlier) | PASS (`tests.test_device_real` + `tests.test_oewn_real`: 15 tests OK, 195 s) |
| `test_real_build_twice_logically_equal` (disk-limited earlier) | PASS (438 s) |
| Starter pipeline with isolated fixtures (`test_starter_pack`, `test_review`, `test_curriculum`, `test_oewn`, `test_learning_pack`) | PASS 98 tests; the real `curriculum --build-pack` still prints BLOCKED (0 approved); stagePack tests confirm fixture and non-redistributable packs are refused for bundling |
| Python full suite | PASS 452 tests OK (216 s) |

**Upgrade verification, APK S6 to p71d (emulator, 2026-12-19).** The S6 APK had been deleted from `dist/`, so it was rebuilt from commit `73b6c5f` (pack 20261218, 176,648,442 B, not kept in `dist/`). Before: English, "teacher" saved in the default "Saved" deck, one card rated (FSRS), goal 1/20 and a 1-day streak, one reading text. `adb install -r` of p71d, then one launch left alone for 100 s. After: dictionary replaced by 20261219 (Settings "Version 20261219 · 281 MiB"); saved word, "Saved" deck, review history (goal 1/20, streak), the FSRS card and the reading text all present; "teacher" now shows English definitions; Chinese pinyin search ("xue2 xiao4" finds 學校) works. Notes: the S6 data was created through the UI with the English language selected, so no S6 Chinese saved word was part of the test; a user-made named deck and a note were created in an earlier S6 attempt only and not rechecked in the final run. Offline: airplane mode on for the post-upgrade checks, and the package requests no INTERNET permission. **One unexplained crash:** on the first launch after the first (broken) upgrade attempt the process died with `ReactHostImpl.onHostPause` "Pausing an activity that is not the current activity"; it did not recur in two later upgrades. Recorded, not diagnosed.

**Final APK:** `dist/learning-language-p71d-debugsigned.apk`, 183,920,554 B, sha256 `91092926624e031d28209c1bc75b9b6fbad4c55e67a4d6c0155a5b216167a4f4`; debug certificate (V2) SHA-256 `fac61745…3b9c`, so it is not a release signature; permissions: only the app's own `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` (no INTERNET); arm64-v8a only; bundled dictionary `phase0-real-device` 20261219 (294,211,584 B, `fixture: false`); no `learning-packs/` (nothing approved to bundle). Earlier builds p71, p71b and p71c stay in `dist/` (git-ignored) and are superseded: p71c still has the upgrade defect.

**Phase 8 engineering readiness:** ready to start once approved: text import, vocabulary extraction, lookup, lessons, FSRS, credits and the upgrade path are verified on an emulator. Not verified: physical device, TalkBack (checklist step 15), dark mode and large font on every screen. **Content-release readiness: NOT ready.** 0 of 475 starter entries are approved, so no starter learning pack can ship; there are no Vietnamese meanings, IPA, zhuyin, audio or example sentences; Chinese has no levels. Content review is independent of engineering.

## Phase 7.1 — Completion, content readiness, device verification (2026-12-19, uncommitted)

**Built**
- Learn from text (`textlearn.ts`, `/text-words`): UTF-8 `.txt` import (BOM stripped; UTF-16, Big5/GBK, binary, empty, >30,000 characters or >400 KB refused with a message) plus the existing paste form; `extractVocabulary` lists unsaved dictionary words of a text by frequency (ties: first appearance), English by exact headword/variant (no stemming), Chinese by longest match incl. Simplified variants, surname/variant-only entries dropped; picks feed the existing lesson flow (`kind: picks`) and so `completeLesson`/FSRS. It is the reusable base for Phase 8 reading.
- Credits (`/credits`, from Settings): licenses and attributions read from the installed packs' `source_release` rows (not hard-coded), plus ts-fsrs and a "not included" note (no TOCFL/TBCL/HSK/TOEIC).
- English definitions (Open English WordNet 2026, CC BY 4.0): `etl/oewn.py` (adapter, matcher, loader, coverage, dry run), CLI `oewn-report` (read-only dry run) and `build --pack real --oewn <path under raw/>`. Definitions go to `sense.definition` (`definition_language='en'`), never to `gloss`; shown as "English definition" in lessons, lookup, search and word detail, separate from translations. There are still no Vietnamese glosses.
- Review tool (`etl/review.py`, `python3 -m etl.cli review-server`): stdlib HTTP server on 127.0.0.1 only, edits `curriculum/en/*.csv` in place through `validate_file`; filter by theme/status, source evidence, per-theme coverage, keep / drop / needs correction (`unsure`) / reset, name required, date stamped, atomic write, nothing auto-approved; POST needs a custom header and JSON, Host must be loopback.
- Starter pack pipeline (`etl.curriculum.to_spec`, `python3 -m etl.cli curriculum --build-pack`): only `keep` rows with reviewer and date, evidence `reviewed`, label "Starter (curated)", lessons of 10 per theme and level; any invalid file blocks the build; exit 3 with "BLOCKED" when nothing is approved (today).
- Bundled learning packs: `stageLearningPacks` (APK assets `learning-packs/`; refuses fixture, non-redistributable, mismatched or tampered packs; absent folder = nothing staged) and `installBundledLearningPacks` (first launch/upgrade, never overwrites a newer or different pack, problems reported not thrown). Manual import unchanged.
- Chinese: `curriculum/zh/README.md` records the legal path; no Chinese lessons, no levels.

**English definition coverage by level (real device pack `phase0-real-device` 20261219; counts are level assignments, 9,853 in total)**

| Level | With definition | Total | % | No WordNet part of speech | Has a WordNet POS but no match |
|---|---|---|---|---|---|
| A1 | 979 | 1,164 | 84.1 | 176 | 9 |
| A2 | 1,327 | 1,411 | 94.0 | 69 | 15 |
| B1 | 2,368 | 2,446 | 96.8 | 45 | 33 |
| B2 | 2,681 | 2,778 | 96.5 | 23 | 74 |
| C1 | 1,011 | 1,064 | 95.0 | 5 | 48 |
| C2 | 913 | 990 | 92.2 | 2 | 75 |
| All | 9,279 | 9,853 | 94.2 | 320 | 254 |

30,155 senses attached to 9,184 lexemes (185,181 OEWN senses read, 150,440 out of scope, 4,587 of the in-scope senses found no matching lexeme and were dropped, 0 rejected). Missing are function words (pronouns, prepositions, determiners, conjunctions, numbers, auxiliaries: WordNet has none) and spelling mismatches (e.g. "film-maker", "well-organized", "carbon footprint", "hairdryer") or POS mismatches ("why" adverb). Nothing was filled in by guessing. Pack `phase0-real` 20261219 (378,814,464 B) and device pack 20261219 (294,211,584 B, sha256 `46148d7c…6919`, +15.3 MB over 20261218) were built beside the old ones; 20261218 is untouched and still matches its manifest. Raw: `raw/oewn/2026-edition/english-wordnet-2026.xml.gz` (11,306,835 B, sha256 `4be64823…1c5c`), registered in `raw/SHA256SUMS.txt` with its own `RETRIEVED_AT.txt`; `raw/` was made writable only for this approved download and locked read-only again; existing raw files and sums lines are unchanged.

**Curriculum review status:** 475 starter entries, 0 reviewed, 475 pending (shopping 186, food-drinks 97, education 69, work 59, family 35, transportation 17, daily-routines 12, greetings 0). No approved content, so **no starter learning pack exists**; the app's starter lessons show the truthful empty state. Blocker: human review.

| Check | Result |
|---|---|
| App `npm test` / `tsc --noEmit` | PASS 109 / PASS |
| Python new and touched suites (oewn 14, review 10, starter pack 6, curriculum, learning pack, topics) | PASS 123 |
| Python full suite | 443 tests: all pass except **2 NOT RUN-equivalent errors, "No space left on device"** (`test_gate8_determinism_and_full_unchanged`, `test_real_build_twice_logically_equal`; the Mac had ~1 GB free; both passed at the Phase 7 baseline). `tests/test_device_real.py` is now pinned to the 20261218 pack its counts describe; `tests/test_oewn_real.py` covers 20261219. |
| Release APK, first build (`gradlew --offline assembleRelease`, arm64-v8a) | `dist/learning-language-p71-debugsigned.apk`, 183,916,602 B, sha256 `a98c84ed…c711`, debug-signed, git-ignored. **Superseded** by p71b: on the emulator its Study cards and lesson recall showed no English definition |
| Release APK p71b, **superseded by p71d** (`gradlew assembleRelease`, arm64-v8a, run with network: the Gradle dependency cache had been deleted; a corrupt `~/.gradle/caches/9.3.1/transforms` was removed) | PASS: `dist/learning-language-p71b-debugsigned.apk`, 183,918,706 B, sha256 `e5be565481c980ca622f5a9f4f4ae70c027796701589d0d41ff746f1a12665b3`, debug-signed, git-ignored; contains pack 20261219; `apksigner` not run; the INTERNET permission is absent (checked on the installed package) |
| Emulator (AVD `ClaudeTest`, Android 37, arm64), checklist run 2026-12-19 | **PARTIAL**: PASS steps 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 17. Defect found and fixed in p71b: Study cards (`review.tsx`) and lesson recall (`lesson.tsx`) did not show the English definition (Study now looks it up live from the installed pack, so cards saved earlier show it too); re-checked on p71b ("begin" card, "skill" recall). Smaller fixes: onboarding no longer shows "Step 5 of 4", "appears 1 time" (checked in code only, not re-viewed). **NOT RUN:** step 2 (upgrade from the S6 APK), step 15 (TalkBack), a physical device. Steps 13 and 14 only partly: dark mode on Home, 2.0x font on Home and lesson preview, not every screen. Manual list: `docs/reviews/device-verification-checklist.md` |
| Emulator observations, not fixed | bottom tab labels are cut at 2.0x font ("Searc…", "Librar…"); Chinese longest-match splits "說明天" as 說明 + 天; the first WordNet sense per part of speech can differ from the CEFR-J sense (e.g. "bat" shows the animal); an empty phonetics line leaves a gap above the definition on the recall card |

## Phase 7 — Content discovery and guided learning (2026-12-19, implemented, uncommitted, device NOT RUN)

Starting point: Phase 6.2 A–C committed as `aff10f8`. 6.2 checkpoint additions after that commit: `python3 -m etl.cli curriculum --checklist` writes `docs/reviews/starter-review-checklist.md` (generated, output only, cannot approve anything; 475 rows pending, 0 approved). Approved and pending stay separate: the app never reads `curriculum/` (a test scans `app/src`), and a learning pack can only contain reviewed/source/mapped items.

**What was built (app only; no ETL, content pack or `user.sqlite` schema change):**
- Per-language preferences (`dailyGoal_<lang>`, `newPerDay_<lang>`, `level_en` as `setting` keys, fall back to the old shared values so existing users see no change); onboarding now 4 steps (language, level, daily plan, done); Settings has one block per language.
- Discover screen (`/discover`, reached from Home and Search): English level chips with verified counts (scale shown as stored: CEFR-J A1–B2, CEFR-J-Octanove C1–C2), part-of-speech filter, alphabetical paged browse; Chinese pinyin-initial browse with surname/variant/cross-reference entries hidden by default (toggle), multi-select of up to 20 words; theme lessons from installed approved learning packs; honest empty state otherwise.
- Guided lesson (`/lesson`): preview, learn pass (lemma, pinyin, verified glosses, level with its scale, optional own note), recall pass (reveal-and-grade when a verified gloss exists, spelling recall when not), summary with per-word add toggles, completion screen.
- Engine integration: finishing a lesson saves words with the same snapshot the Save button stores, adds them to the default deck and creates cards through the existing `ensureCards`; scheduling is untouched (cards start New and flow through the normal FSRS queue under the daily new-card limit). Atomic, idempotent, per language; a lesson is recorded as a `study_session` (activity `lesson`).
- Home: "Start here"/"Your learning plan" card (English: level progress from verified counts, continue last lesson; Chinese: honest next steps), existing review/goal cards unchanged.
- Learning pack reader and installer (`learningPack.ts`, `learningPacks.ts`): strict manifest parse, SHA-256 and size check, dictionary compatibility, runtime table/meta/evidence checks, redirect-aware ref resolution, unresolved refs skipped. A Python-built pack was verified through the TS gate (interop check, scratch).
- `saveWord`/`snapshotOf`/`isSaved` moved to `saved.ts` (re-exported from `userDb.ts`, behaviour identical).

| Check | Result |
|---|---|
| App `npm test` | PASS 95 (63 before): learn 16, lessons 9, learningpack 6, per-language settings 1, rest unchanged |
| `tsc --noEmit` | PASS |
| Metro bundle `npx expo export --platform android` | PASS (3.7 MB hbc) — proves the new screens compile and bundle; not an APK |
| Python suite | PASS 416 (415 + checklist test) |
| Mutation checks on lessons/planner/pack reader (9 breaks) | all CAUGHT |
| Real-pack checks | level counts equal 1,164/1,411/2,446/2,778/1,064/990; A1 pages cover each word exactly once; A1 lesson planned in 7 ms; Chinese initial b: 7,409 entries, 376 hidden as noise, every sampled hidden entry has only pointer/surname glosses |
| Bundled dictionary pack | hash still equals its manifest; saved words, cards, review history preserved (tests) |
| Emulator / physical device | **NOT RUN** (no device attached; no APK built this session) |
| TalkBack, large font, light/dark visual pass | **NOT RUN** (components use theme tokens, text labels, 44–48 dp targets; unverified on screen) |

**Deviations from the Phase 7 plan, with reasons:** (1) No automatic Chinese lesson: "shortest first" was tried against the real pack and returned rare characters (䰾 丷 蚆), so Chinese lessons come only from words the learner picks (or approved packs); recorded in `learn.ts`. (2) Themes are offered only through approved learning packs (none bundled: all 475 starter rows are pending review), so on a fresh install the Themes section shows an honest empty state. (3) "Learn words from a pasted text" and `.txt` import (P7-4, P7-6) were not built; credits screen not built. (4) Lesson completion reuses `study_session`; no migration.

**Honest limits:** English lessons have no meanings (the pack has none); recall there is spelling only. Chinese has no levels. Pronunciation is pinyin text only (no audio). No example sentences (none verified in the pack). Theme browsing by CEFR-J tag is not shown, because it would present unreviewed mapped tags as a curriculum.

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
