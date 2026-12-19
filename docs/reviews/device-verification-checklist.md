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
