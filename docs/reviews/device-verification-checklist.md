# Device verification checklist (Phase 7.1)

Status 2026-12-19: **PARTIAL run on the emulator** (AVD `ClaudeTest`, Android 37, arm64; the Mac had 19 GB free). The first attempt that day failed for lack of disk space; the second ran. See the Result column. No physical device is connected. APKs tested: p71, then p71b (the fix build).

APK under test: `dist/learning-language-p71-debugsigned.apk`, 183,916,602 bytes, sha256 `a98c84ed23055e9825f2811440190bc93d3a2fe3f3af22bf48b84bde6074c711`, arm64-v8a, debug-signed, git-ignored. Contains dictionary `phase0-real-device` 20261219 (with English definitions). Needs about 0.3 GB free for the app's own copy of the dictionary plus the APK; plan for 1 GB free on the device.

Run on a device or emulator with at least 3 GB free. Mark each line PASS / FAIL / N/A with the date.

| # | Step | Expected | Result |
|---|---|---|---|
| 1 | Fresh install, launch | "Setting up your dictionary" with progress; then onboarding; no network prompt; no permission prompts | PASS (p71) |
| 2 | Upgrade: install the older `learning-language-s6-debugsigned.apk` first, save two words and rate one card, then `adb install -r` the new APK | saved words and card history intact; dictionary replaced by 20261219; English word detail now shows "English definition" | PASS on p71d (rebuilt S6 from `73b6c5f`): data kept, dictionary replaced by 20261219. p71c FAILED this step (see defects) |
| 3 | Onboarding English path | choose English, level, daily goal; lands on Home with a learning plan card | PASS |
| 4 | Onboarding Chinese path | choose Traditional Chinese; no level picker is claimed as official; Home shows the Chinese dictionary/browse card, no automatic "next words" | PASS ("no verified level data"; no automatic next words) |
| 5 | Discover / lessons (English) | pick A1; a 10-word lesson previews, shows English definition under a label, completes, words appear in Library and in the Study queue | PASS; recall showed no definition on p71, fixed, PASS on p71b |
| 6 | Read: paste text | add English and Traditional Chinese text; words are tappable; lookup sheet shows meaning/definition and Save | PASS (English paste; Chinese via .txt) |
| 7 | Read: import .txt | pick a UTF-8 .txt: opens; a Big5/GBK file, an empty file and a 400 KB+ file each show a clear error and import nothing | PASS: UTF-8 Chinese opens; Big5, empty and 520 KB files each refused with a clear message, nothing imported |
| 8 | Learn words from this text | list ordered by frequency, already-saved words excluded; start lesson with picks; words saved | PASS (saved words excluded; "appears 1 times" fixed in p71b) |
| 9 | FSRS | rate cards Again/Hard/Good/Easy; due dates change; undo works; goals count | PASS on p71; Study card lacked the definition, fixed, PASS on p71b |
| 10 | Persistence | force-stop and relaunch: saved words, cards, texts remain; `adb install -r` again keeps them | PASS (force-stop and `install -r` keep data) |
| 11 | Airplane mode | steps 5-9 work with airplane mode on (the APK declares no INTERNET permission) | PASS (airplane mode on; no INTERNET permission) |
| 12 | Language isolation | English tab never shows Chinese entries or goals; per-language daily goal/new-per-day independent | PASS (each language shows only its own texts) |
| 13 | Light / dark | both themes readable on Home, Discover, lesson, Read, word detail, credits (contrast 4.5:1) | PARTIAL: dark mode OK on Home; other screens not viewed |
| 14 | Large font | Settings > Display > Font size largest: no clipped text or unreachable buttons on lesson and text-words screens | PARTIAL: 2.0x font readable on Home and lesson preview; tab labels now complete on p71d; text-words not checked |
| 15 | Accessibility | TalkBack reads lesson card, checkboxes on the words list ("appears N times", checked state) and buttons; touch targets >= 48 dp | NOT RUN |
| 16 | Credits | Settings > Sources and licenses lists CEFR-J, Octanove, CC-CEDICT and Open English WordNet with license and attribution read from the pack, and states TOCFL/TBCL/HSK/TOEIC are not included | PASS |
| 17 | Bundled learning pack | with no approved content, Discover shows the truthful empty state for starter lessons (no fake lessons) | PASS |

APK inspection done without a device: contains `assets/pack/manifest.json` (packVersion 20261219) and `assets/pack/content.sqlite` (294,211,584 B); no `assets/learning-packs/` (nothing approved to bundle); the JS bundle includes the new screens. The installer accepted both p71 and p71b on the emulator (`adb install` Success).

**Defects found by this run, fixed in p71b** (`dist/learning-language-p71b-debugsigned.apk`, 183,918,706 B, sha256 `e5be5654…65b3`): Study cards and lesson recall omitted the English definition; onboarding showed "Step 5 of 4"; "appears 1 times". **Open:** bottom tab labels cut at 2.0x font; "說明天" longest-match split; first-sense definitions can differ from the CEFR-J sense ("bat"); an empty phonetics line leaves a gap on the recall card.

**Upgrade defect (P1), found by step 2 on p71c, fixed in p71d** (`dist/learning-language-p71d-debugsigned.apk`, 183,920,554 B, sha256 `91092926…67a4f4`): the app ended with an empty dictionary after an S6 upgrade. See STATUS "Phase 7.1 final stabilization" for root cause and verification. Still NOT RUN: step 15 (TalkBack), a physical device; steps 13 and 14 only partly. Open (deferred, with reasons in STATUS and BACKLOG): "說明天" segmentation; first-sense definitions not matched to the CEFR-J sense.

## Phase 8 reading (emulator `ClaudeTest`, APK `p8a`, 2026-12-19; synthetic fixture reading pack imported through the system file picker)
| # | Step | Expected | Result |
|---|---|---|---|
| 18 | Upgrade p71d → p8a keeps data | saved word, review, goal 1/20, streak and the imported text survive; user schema 5 → 7 | PASS |
| 19 | Import a reading pack (manifest.json + reading.sqlite) | pack installs and its passages are listed | PASS after fixing a defect (moved manifest went missing); also fixed in the learning-pack importer |
| 20 | Library | English shows only English passages with topic, "Reading (curated) A1", length, "about 1 min"; Chinese shows only the Chinese passage; filters, bookmark, progress, "Finished" | PASS (filters: layout checked; bookmark toggle present; Saved filter not exercised) |
| 21 | Reader | tap word → sheet with state, senses, Save, Mark as known; highlight colours/underline update after an action; long-press → sentence sheet (no translation shown when the pack has none) | PASS |
| 22 | Inflection guess | "lessons" → "lesson" labelled as a guess | PASS |
| 23 | Controls | text size, line spacing, highlight on/off with key | PASS (size and spacing, highlight key shown); highlight Off not exercised |
| 24 | Progress persistence | finish, force-restart: item still "Finished" | PASS; resume-from-middle NOT RUN (the fixture passages fit on one screen) |
| 25 | Comprehension quiz | mcq, true/false, vocabulary and cloze graded, explanations shown, result 3 of 4 stored and shown on Home | PASS |
| 26 | Offline | airplane mode: Chinese passage opens, "學校 xué xiào" lookup works | PASS |
| 27 | Dark mode | reader readable | PASS |
| 28 | TalkBack on tappable words and quiz | reads and operates | NOT RUN |
| 29 | Physical device | all of the above | NOT RUN |
| 30 | Interrupted reading-pack install recovery | next import cleans a folder without a manifest | NOT RUN (code written, unit-untested) |

## Phase 8 closure additions (emulator, 2026-12-19, APK p8b)
| # | Step | Expected | Result |
|---|---|---|---|
| 31 | Lifecycle stress: 16 home/relaunch cycles, 3 task-switch/back, reinstall + relaunch | no app crash | PASS (the earlier `onHostPause` assertion did not reproduce) |
| 32 | Long passage (40+ paragraphs): scroll, leave, force-stop, relaunch | library "Continue reading … 18% read"; reopen resumes near the same paragraph | PASS (resumed at paragraph 9 after leaving near 10) |
| 33 | Sideload draft preview pack (20 passages) via the picker | installs; English and Chinese lists; passage shows "UNREVIEWED DRAFT" | PASS |
| 34 | Chinese draft passage: sentence sheet | Vietnamese translation shown, labelled UNREVIEWED | PASS ("Translation (vi, UNREVIEWED draft)"; checked on the earlier build of the pack, whose Chinese text still used half-width commas, since fixed in the drafts) |
| 35 | Interrupted reading-pack install recovery | next launch removes `.tmp-*` and manifest-less folders | NOT RUN (APK not debuggable; code added, untested) |
| 36 | Physical device, TalkBack | all of the above | NOT RUN |


## Phase 9 additions (emulator, 2026-12-20, APK p9a)
| # | Step | Expected | Result |
|---|---|---|---|
| 37 | Read tab > Listen: library | Listen chip, UNREVIEWED tags, "about N min spoken", per-item audio line | PASS |
| 38 | Open a zh draft, Play | zh-TW voice reported; sentence highlight advances; pause/resume | PASS (voice status first read "listed but not downloaded", then "reported offline" after init; see BACKLOG) |
| 39 | Airplane mode ON, play an English text through the device voice | plays, sentence index advances | PASS (airplane_mode_on=1; en-US voice reported offline) |
| 40 | Dictation, wrong answer | accuracy, missing/wrong/extra listed with labels, attempt number | PASS (zh, answer "abc": 0%, characters listed as missing) |
| 41 | Shadowing, press Record | Android permission prompt appears only now; Deny shows a graceful message and everything else works | PASS |
| 42 | Allow, record, stop, play back | take appears with duration; plays | PASS |
| 43 | Recording, press Home, return | recording ended, no recording in background, take kept | PASS (after fix: take saved with a note) |
| 44 | Import the PREVIEW audio pack (91 clips) via the picker, open a passage | "PREVIEW audio: machine-generated and not reviewed" shown; clips play through the file player | PASS |
| 45 | Settings > voices: Test voice / Check again / voice picker | status text, voices listed | PASS (list shown; audible output not judged by tooling) |
| 46 | Home Listening card after use | finished / time / dictation accuracy | PASS |
| 47 | Delete a recording, Delete all, delete a text with recordings | file and row removed | Unit-tested (`listening.test.ts`); on-device delete tap NOT RUN |
| 48 | Restart persistence of listening position and attempts | resumes at the sentence reached | PASS ("Continue listening … 50% heard" after relaunch) |
| 49 | Interrupted audio/reading pack install recovery | cleanup keeps valid packs | Planner unit-tested; device run NOT RUN |
| 50 | Physical device, TalkBack, Bluetooth audio | all of the above | NOT RUN |

## Phase 10 additions (emulator, 2026-12-20, APK p10)
| # | Step | Expected | Result |
|---|---|---|---|
| 51 | Study > Open grammar lessons with no pack | empty state explains how to import | PASS |
| 52 | Import `dist/phase10-grammar-preview` (manifest.json + grammar.sqlite) via the picker | installed, "PREVIEW: unreviewed drafts" note; lessons listed with UNREVIEWED tag | PASS (after fixing an install bug: a moved database file was missing; install now copies and verifies) |
| 53 | Lesson flow Context > Explanation > Guided > Recall > Application > Review (English) | steps shown, Vietnamese text, labelled examples, practice | PASS |
| 54 | Exercises: multiple choice, match (6 pairs), fill, error-fix, ordering, build-a-sentence (self-assessed) | feedback with Vietnamese explanation; self-assessed asks for self-judgement | PASS (error-id and transform not individually driven on the device; engine unit-tested) |
| 55 | Finish lesson | first-try score, mastery level, next-review date, "completion is not mastery" | PASS ("Needs review", next review date shown after a deliberately poor run) |
| 56 | Mistake Notebook | wrong answers listed with expected/submitted/category; filters; retry replays the exercise from the pack | PASS |
| 57 | Chinese lesson opens and renders | Traditional characters, Vietnamese text | PASS (context step) |
| 58 | Restart persistence | progress, mastery, plan survive force-stop | PASS |
| 59 | Airplane mode ON, open a lesson | works (the app has no INTERNET permission anyway) | PASS (airplane_mode_on=1) |
| 60 | Home "Today's plan" | items with minutes and reasons; mistake retry appears after mistakes; done flags | PASS |
| 61 | Dark mode review, long session, 40-minute plan | no clipping | NOT RUN |
| 62 | Physical device, TalkBack (lesson, exercises, notebook, plan) | all of the above | NOT RUN |
| 63 | Study > Learning path: both languages show Foundation units with prerequisites; Continue card opens the next activity | in order, locked units explain why | PASS (emulator): both languages list 5 Foundation-1 units; Continue opens the next activity; prerequisites shown; after passing unit 1 the Continue card moved to unit 2 |
| 64 | Unit screen: open a vocab, grammar, reading and listening activity; Mark done / Skip / Undo; speaking and writing guided task | state follows real history; self-checks are not graded | PASS (emulator): vocab (EN 11 words; zh with pinyin), grammar and listening opened real lessons; speaking task showed checklist and model answers and finishing marked it done. Mark done works. Undo mark is now shown for every hand mark (fixed after this run; Undo NOT RE-RUN) |
| 65 | Unit check: take it, then re-take; weak concepts listed | completed is not mastery; self-checks unscored | PASS (emulator): 6 questions (MCQ and fill), Passed 83% with a weak concept listed and unscored self-checks; the unit shows Assessment passed + Needs review (completed is not mastery). Re-take NOT RUN |
| 66 | Goals: minutes, language priority (no fixed 60/40), target date, pause one language, path on/off | Home plan follows the settings | PASS (emulator): 45 min applied (41 of 45 min); English paused showed the pause note and only Chinese items; un-paused again. Target date and the path switch NOT RUN on device (unit-tested) |
| 67 | Content packs: list all four kinds + curriculum; import; replace (confirm); remove older versions; remove (history kept warning) | installed list correct, user data intact | PASS (emulator): 5-6 packs listed with type/version/language/size/PREVIEW/dependencies; curriculum import by file picker; grammar replacement 20261220 to 20261221 with the older-version prompt (REMOVE), pack count unchanged; curriculum removal with the history-kept warning, then the path screen said No curriculum installed; re-import restored the path and the passed unit |
| 68 | Interrupted install (force-stop during import), reopen | previous valid pack still works, no half-installed folder | NOT RUN on device (covered by crash-injection unit tests) |
| 69 | Settings > Reset grammar progress | destructive confirm; cancel changes nothing | PASS (emulator): destructive confirm shown; Cancel left everything unchanged. Confirming the reset NOT RUN on device (resetGrammar is unit-tested) |
| 70 | Matching exercise on a small screen (two columns) | both columns visible without scrolling at 6 pairs | PASS (emulator): a 3-pair zh match fits in two columns without scrolling; re-matching, matched summary and Check feedback work. 6 pairs NOT RUN |
| 71 | Mistake Notebook: retry a missed reading question | opens only that question | NOT RUN on device (quiz `only=<ord>` added); needs a missed reading question in the notebook |
| 72 | Dark mode, extended session on the new screens | no clipping | NOT RUN |
| 73 | Physical device, TalkBack on path, unit, goals, packs | all of the above | NOT RUN |

### Phase 11 notes (emulator `ClaudeTest`, not a physical device)
- Exercise types seen on device this phase: multiple choice, fill, order, find-the-mistake, correct-the-sentence, match, build-a-sentence (self-assessed). Rewrite (transform) is covered by engine unit tests only and was NOT seen on device. A full zh-TW grammar lesson (6 steps) ran to the review screen.
- Dark mode: path, settings and the reset dialog rendered legibly; the other new screens not reviewed in dark. Extended session NOT RUN.
- Airplane mode NOT RUN this phase; the APK has no INTERNET permission (aapt and dumpsys: 0).
- Interrupted install on device NOT RUN; the shared installer is covered by crash-injection tests at every step.

### Phase 11 notes (emulator `ClaudeTest`, not a physical device)
- Exercise types seen on device this phase: multiple choice, fill, order, find-the-mistake, correct-the-sentence, match, build-a-sentence (self-assessed). Rewrite (transform) is covered by engine unit tests only and was NOT seen on device. A full zh-TW grammar lesson (6 steps) ran to the review screen.
- Dark mode: path, settings and the reset dialog rendered legibly; the other new screens were not reviewed in dark. Extended session NOT RUN.
- Airplane mode NOT RUN this phase; the APK has no INTERNET permission (aapt and dumpsys both show none).
- Interrupted install on device NOT RUN; the shared installer is covered by crash-injection tests at every step.

### Phase 12.1 (emulator `ClaudeTest`, 2026-12-22, not a physical device)
| # | Step | Expected | Result |
|---|---|---|---|
| 74 | Fresh install, open Settings > AI | AI is off; everything else works | PASS |
| 75 | Test provider, run a task | labelled placeholder answer, no network | PASS |
| 76 | AI network build: enter a public address | refused with a reason | PASS (8.8.8.8) |
| 77 | AI network build: allow a computer, run English and Chinese tasks | consent text, real answer, checks, tokens, exact text shown | PASS (Gemma 4 E2B on llama-server) |
| 78 | Run the same request again | saved answer, no new request | PASS (0.1 s) |
| 79 | Cancel while the model is writing | returns at once, server stops | PASS |
| 80 | Server stopped | clear message, no fallback | PASS |
| 81 | Import a 533 MB model; select; remove | hash checked, space returned | PASS |
| 82 | Import with too little space; cancel a copy | refused; nothing left behind | PASS |
| 83 | Force-stop during the copy, reopen | leftover deleted, no broken model | PASS (stopped after about 110 MB) |
| 84 | Phase 11: Undo mark; remove the grammar pack while a unit needs it; reinstall | mark reverts; warning names the dependent pack; "Lesson not found" instead of a crash; mistakes kept | PASS |
| 85 | Practice task when no reviewed lesson is installed | says there is nothing to suggest from; with drafts allowed, the answer is marked as based on drafts | PASS, after fixing a crash found by this step |
| 86 | Physical phone, TalkBack, battery and heat, home Wi-Fi | all of the above | NOT RUN |

### Easier import (emulator `ClaudeTest`, 2026-12-22, not a physical device)
| # | Step | Expected | Result |
|---|---|---|---|
| 87 | Fresh install of the preview APK, open Content packs and Learning path | 4 packs and the units are there without an import, marked PREVIEW / UNREVIEWED | PASS |
| 88 | Preview APK: remove a pack, restart the app | it stays removed; the dependent pack says what is missing | PASS |
| 89 | Default APK, no packs: import the one-file zip, then import it again | 4 packs installed; the second time "Already installed" | PASS |
| 90 | Import a zip without packs | "This .zip file holds no content packs."; nothing installed | PASS |
| 91 | Import manifest.json and .sqlite together | installed as before | PASS |

### Backup privacy (emulator `ClaudeTest`, API 37, 2026-12-22, Android's local test transport, app started first)
| # | Step | Expected | Result |
|---|---|---|---|
| 92 | `bmgr backupnow` on the old and the new default and preview builds, cloud mode | old: accepted (then "Size quota exceeded"); new: "Backup is not allowed" | PASS |
| 93 | The same in device-transfer mode, new builds | still accepted (stops at the test transport's size limit, so no transfer was completed) | PASS |
| 94 | Install the new default build over the old one | setup and 4 packs kept | PASS |
| 95 | Physical phone, Android 11 or older, a Google account, a real transfer to another phone | as in `docs/PRIVACY.md` | NOT RUN |

An app that has not been opened since its data was cleared also reports "Backup is not allowed", so open it before this test.
