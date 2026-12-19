# Phase 7 implementation plan — first-launch content and discovery (proposal, awaiting approval)

> **Status:** implemented in reduced form on 2026-12-19; see `docs/STATUS.md` (Phase 7) for what was built and the deviations (no automatic Chinese lessons, no text-import slice, themes only via approved packs). Original text follows. Previously: this is the Phase 7 (Guided Learning) plan, to be re-scoped after Phase 6.2 slices A–C. It is sequenced after `docs/plans/phase-6-2-data-foundation-plan.md`; Reader loose ends such as `.txt` import now belong to Phase 8 (Reading and Immersion) in `docs/roadmap/updated-roadmap.md`. Its data assumptions are partly out of date: English topic tags exist in the raw CEFR-J file (2,157 tagged rows, nouns only), so topic browsing is possible for those after review. Re-scope before approval.

Date: 2026-12-19. Spec basis: `docs/audits/phase-6-feature-audit.md`, `docs/roadmap/updated-roadmap.md`. No implementation has started.

**Goal.** A fresh install must give a learner something to do in under a minute without typing a word: choose a language and level, browse real vocabulary, start a short guided session, and see a useful Home — using only data already in the bundled pack.

**Constraints.** Offline, local-only, no new permission, no new dependency (the document picker for `.txt` is already installed), no change to `user.sqlite` beyond `setting` keys (no migration expected), no change to the content pack or the ETL. Existing Search, Study, Library, Reader, Settings keep working. Design direction stays "ink on paper" (UI/UX Pro Max owns UX, Expo skills own implementation, per `docs/SKILL_ROUTING.md`).

## What the data allows (and therefore what this phase can honestly do)

| Request | English | Traditional Chinese |
|---|---|---|
| Select level | **Yes** — CEFR A1–C2 (9,853 verified level rows) | **No** — no level data. Onboarding says so and does not offer a fake level |
| Browse without a query | **Yes** — by level × part of speech | **Partly** — dictionary entries by pinyin initial, with surnames, variants and cross-references hidden by default (rule based on the source's own gloss text; a toggle shows everything). Not leveled, not "common first": there is no frequency data |
| Explore by topic | **No data** — not offered | **No data** — not offered |
| Guided session | **Yes, limited** — words from your level, shown with level and POS; no meaning exists, so the learner writes their own note (existing D1=A behavior) | **No** in this phase. Replaced by "learn words from a text you pasted" (Reader texts + dictionary; verified data) |
| Meaningful Home with nothing saved | Level progress ("0 of 1,164 A1 words saved"), "Start here" card | Start-here card (browse / paste a text), no level progress |

Topic browsing is deliberately absent rather than approximated. It is listed in the roadmap for after a topic-bearing source is approved (Phase 11, or earlier through Phase 6.2 slices).

## Approaches considered

1. **Browse and guided session on the existing bundled data (recommended).** Delivers a usable first launch now; honest about the English no-meaning limit. Cost: English learning stays shallow until Phase 8.
2. **Wait for Kaikki/TBCL (Phase 8) and build everything once.** Better product, but needs downloads you have not approved and leaves the app empty meanwhile.
3. **Hand-written starter lists.** Fast, but means inventing level and topic mappings; forbidden by the project rules.

Recommendation: 1, and approve the Phase 6.2 source decisions in parallel so English meanings are not far behind.

## Slices (each independently shippable, in order)

### P7-1 Content discovery service and Browse screen
- New `src/lib/browse.ts`: `listByLevel(content, {lang, level, pos?, after?, limit})` (keyset pagination, stable order), `levelCounts(content)`, `listZhByInitial(content, {initial, hideNoise, after?, limit})`, `isNoiseGloss(text)`.
- Search tab gets a segmented control "Search | Browse" (no sixth tab). Browse: English → level chips A1–C2 with counts from the pack, POS filter, list; Chinese → A–Z initials, noise toggle, disclosure line "Not sorted by difficulty; levels are not available yet". Rows open the existing word screen. Save is the existing flow.
- Order within a level is alphabetical (the only order the data supports); labelled as such.
- Check the query plans against the device pack (`EXPLAIN QUERY PLAN`); if a scan of the 9,853-row level table is acceptable it is kept, otherwise ask before adding an index (pack change).

### P7-2 Onboarding and settings: level and new-words-per-day
- Onboarding step "Your level": English A1–C2 (default A1) with the CEFR-J attribution line; Chinese shows an explanatory card instead of levels. Step "Daily plan": reviews goal (existing) and new words per day (existing `newPerDay` setting; today only in Settings).
- Stored as `setting` keys (`level_en`), additive; defaults applied for existing users.

### P7-3 Guided session (English)
- New `src/lib/guided.ts`: `nextWords(content, user, {level, count})` — unsaved English words of the chosen level, in a deterministic order (stable hash of the lexeme id, so a session is reproducible and not "most useful first"; the screen says "from level A1"). `acceptGuidedWord` saves into the default deck (existing save path) so a card is created.
- Screen `app/learn.tsx`: one word at a time, level and POS shown, note field, "Add to my deck" / "Skip" / "I already know it" (the last two are recorded only as session state, not as review data), summary at the end, hand-off to Study.
- Zero-meaning notice is explicit and links to Search for the word's detail (level, sources).

### P7-4 Chinese: learn from my text
- From a Reader text, "Learn words from this text" lists dictionary words found by the existing segmenter that are not saved yet, each with pinyin and gloss (from CC-CEDICT), selectable, then saved to the default deck.
- No new data source; reuses `tokenize` and `knownHeadwords`.

### P7-5 Home with no saved words
- Home shows, when there are no cards: a "Start here" card (English: "Learn 10 new A1 words" → P7-3, "Browse by level" → P7-1; Chinese: "Browse the dictionary", "Paste a text to read") and, for English, level progress "saved N of M" per level from verified counts. After the first card, the existing dashboard leads.

### P7-6 Credits, attribution and loose ends
- Settings → "Sources and licenses": CEFR-J (citation text from its README), Octanove (CC BY-SA 4.0), CC-CEDICT (CC BY-SA 4.0) read from the pack's `source_release` rows, not hard-coded; fix the Settings sentence.
- Reader `.txt` import using the installed document picker (size limit equal to the paste limit, UTF-8 only, rejected otherwise).
- Library: filter by deck and status (already in the backlog).

### P7-7 Verification debts (no new code expected)
Update over existing data (`install -r` keeps saved words and cards), airplane mode run, low-storage first launch, English Reader on device, TalkBack and large-font pass over the new screens.

## Acceptance criteria

Fresh install, emulator, airplane mode on, no typing of a search query:
1. **AC1** Onboarding offers English or Traditional Chinese, a level (English only; Chinese shows why not), a daily review goal and new-words-per-day.
2. **AC2** English Browse lists A1 words without a query; counts per level equal the pack (A1 1,164 · A2 1,411 · B1 2,446 · B2 2,778 · C1 1,064 · C2 990, counted by lexeme with a level row on that label; the 96 words with two scales are counted per scale as in the pack).
3. **AC3** Chinese Browse by initial hides surname/variant/cross-reference entries by default, shows them when toggled, and states that levels are unavailable.
4. **AC4** "Learn 10 new A1 words" shows 10 distinct unsaved A1 words, deterministic across two runs with the same state, saves chosen words, and those words appear in Library and Study as new cards.
5. **AC5** Home with zero saved words shows the Start-here card and (English) level progress; it never shows a meaning, level, translation or example that is not in the pack.
6. **AC6** No screen displays a topic, a TOCFL/TBCL/TOEIC label, a Vietnamese gloss, an example sentence or audio control.
7. **AC7** Saved words survive an update install; `user.sqlite` content-hash of saved words/cards identical before and after.
8. **AC8** Credits screen lists the three sources with license and attribution read from the pack.
9. **AC9** No new permission in the APK; no network access.
10. **AC10** A pasted Chinese text yields a selectable list of unsaved words with pinyin and gloss; saving creates cards.

## Test strategy

- **Unit (node:test, real pack via `node:sqlite`, skipped with NOT RUN when the pack is absent):** level counts equal the pack; keyset pagination has no gaps or repeats across pages; POS filter; noise rule on fixed examples (a surname entry, a "variant of" entry, a normal entry) and a documented false-positive/negative sample from the real pack; guided selection determinism, excludes saved words, respects level; unsaved-words-from-text; level progress math.
- **Query plans:** `EXPLAIN QUERY PLAN` for each new query, recorded; budget p95 ≤ 50 ms warm on the emulator (UI-measured).
- **User-data safety:** existing migration tests unchanged; a test that new settings keys do not alter existing rows; update-over-existing-data on the emulator (AC7).
- **Emulator:** scripted run of AC1–AC6, AC8, AC10 with screenshots; airplane mode run; light and dark theme on each new screen; large font (1.3×) and TalkBack label pass on the new screens.
- **Regression:** full `npm test` and `tsc`, Python suite unchanged (no ETL or schema change).
- **Reporting:** every check recorded in `docs/STATUS.md` as PASS / FAIL / NOT RUN with the command or evidence. A physical device remains NOT RUN unless you provide one.

## Risks and blockers

| # | Risk / blocker | Effect | Mitigation |
|---|---|---|---|
| R1 | English has no meanings in the pack | The guided English session teaches recognition and self-written notes only; weak learning value | State it in the UI; approve a meaning source (Kaikki or user-owned) for Phase 8 now; do not invent glosses |
| R2 | No Chinese levels | No Chinese level path or guided session in Phase 7 | "Learn from my text" and browse; Chinese level route in Phase 6.2/11 (download approval, XLSX parser decision, license check) |
| R3 | No topic data | Topic exploration is not delivered | Excluded and said so; revisit through Phase 6.2 (English tags from CEFR-J exist; Chinese none) |
| R4 | Noise heuristic for Chinese is based on English gloss prefixes | May hide a real entry or show a variant | Toggle to show all; sample reported; no claim of completeness |
| R5 | Deterministic order is arbitrary, not pedagogical | Learners may feel the words are random | Label it; ordering by frequency needs a frequency source (not available) |
| R6 | BY-SA obligations for a public APK | Release blocker only if the app is distributed publicly | Credits screen now; your decision on public distribution before Phase 14 |
| R7 | Pack is 266 MiB, installed footprint ~475 MiB, over Play's base limit | Store release blocked; low-storage first launch untested | Out of scope here; tracked for Phase 14 |
| R8 | Everything is emulator-verified only | Device-specific issues (fonts, IME, TalkBack) may remain | NOT RUN is reported; physical device pass needs a device |
| R9 | The device pack has no index on level label (`level_by_lexeme` is on lexeme id only; checked), so a level query scans the 9,853-row level table | Probably tens of ms, unmeasured; slow on low-end phones is possible | Measure with `EXPLAIN QUERY PLAN` and on the emulator; ask before any index (it would change the pack) |

## Out of scope for Phase 7

Topics, Tatoeba, audio and TTS, grammar, exercises, TBCL/TOCFL, TOEIC lists, Vietnamese, adaptive scheduling, backup/export, any download, any pack or ETL change.

## Workflow when approved

Superpowers (plan → TDD per slice → verification), UI/UX Pro Max for the Browse, onboarding and Start-here designs (one short design check per slice, no separate spec unless you want one), Expo skills for implementation, `language-dictionary` for lookup/browse queries, `language-learning-engine` for card creation, `language-domain-acceptance` evidence in the same report. Risk-based review: full review only for anything touching card creation or settings migration. One commit per slice, only when you ask; no push without your yes.
