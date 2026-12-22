# Roadmap (proposal, awaiting approval) — revised 2026-12-19

Basis: `docs/audits/phase-6-feature-audit.md`, `docs/audits/phase-6-2-dataset-research.md`, `docs/plans/phase-6-2-data-foundation-plan.md`, `docs/evidence/source-license-evidence-2026-12-19.md`. Once approved this replaces the phase list that used to be in `MASTER_PROMPT.md`. Nothing below Phase 6.2 is started.

**Product direction.** A complete offline-first English and Traditional Chinese learning application: guided vocabulary, reading and immersion, listening, grammar and exercises, FSRS review. Not merely a dictionary and flashcard app. The dictionary dataset and the learning dataset are separate.

**Principles.** Finish half-built work before adding areas. Show only verified content. No cloud, accounts, paid APIs. Every download and every new dependency is approved separately. No dataset is bundled without verified redistribution rights. Curated levels are labeled as curated, never as TOCFL/TBCL/TOEIC.

## Order of work

| Phase | Theme | Delivers | Needs approval for | Depends on |
|---|---|---|---|---|
| **6.2** | **A–C done 2026-12-19 (uncommitted); starter lists await human review.** Dataset enrichment and learning-content foundation | Slices A–C (no downloads): English topic tags recovered from raw CEFR-J, learning-pack schema/builder/validator on fixtures, reviewed English starter lists. Then, one approval each: English definitions (Open English WordNet), Vietnamese and example probes, MOE verbatim reference layer, enriched pack rebuild with compatibility proof | each download; the Chinese level route | — |
| **7 / 7.1** | **Guided Learning (implemented 2026-12-19, uncommitted; 7.1 added text learning, credits, English definitions (94.2% of levelled words), review tool, starter-pack pipeline, bundled-pack support, APK; NOT complete: 0 of 475 starter entries approved, device NOT RUN; see STATUS)** | Level choice and new-words-per-day in onboarding, browse without typing (English by level, part of speech, reviewed topics), guided "learn new words" sessions from the learning pack into the existing deck/FSRS path, Home that is useful with no saved words, credits screen, Library filter, verification debts | none new if 6.2 A–C are done; meanings and Chinese depend on later 6.2 slices | 6.2 A–C |
| **8** | **Reading and Immersion** (slices A–F implemented 2026-12-19, uncommitted: reading packs, library, interactive reader, vocabulary states, comprehension, analytics; no approved content yet; device NOT RUN) | `.txt` import (document picker already installed), English reading on device, sentence bank and examples (Tatoeba, if approved), graded reading material only from licensed or user-supplied texts, "learn words from this text" | Tatoeba download; any bundled text needs a license reading | 6.2, 7 |
| **9** | Listening and pronunciation (**prepared, not started**: see below) | Decide the audio route first (OS speech versus licensed recordings), then playback, repeat, transcripts, dictation | audio source or TTS dependency; storage budget | 8 |
| **10** | Grammar and exercises | Grammar points and cloze/multiple-choice built only from verified sentences | grammar source | 8 |
| **11** | Educational content expansion | More topics and levels; Chinese levels via a permitted route (permission, or user-supplied local import as a non-redistributable pack, or independently curated and labeled as such); Kaikki IPA; Octanove duplicate policy | permission/downloads/license review | 6.2, 7 |
| **12** | Adaptive learning | FSRS parameter fitting from the learner's history, smarter daily plan | none new; needs review history | 7 |
| **13** | TOEIC and TOCFL preparation | Original or licensed practice only; no TOEIC/TOCFL provenance claims without a source | content source and legal review | 9–11 |
| **14** | Production readiness | Physical-device and TalkBack passes, owner-controlled backup/export (requirements in `docs/PRIVACY.md`), license compliance and credits, store-size strategy, signed release | signing keys, store accounts | all |

Phase 12 can move earlier if review history accumulates; adaptive scheduling of empty content has no value, so it follows content.

## What stays out until its source exists

Chinese levels and topics, Vietnamese glosses, TOEIC lists, graded texts, audio. English topics exist only for CEFR-J thematic tags (2,157 of 7,799 rows, nouns, A1–B2) and only after review.

## Not duplicated (works today, reused as is)

FSRS, decks, notes, daily goal and streak, Reader lookup and save, bundled pack setup, import and reset in Settings, stable ids, `user.sqlite`.

## Open decisions

See section 12 of `docs/plans/phase-6-2-data-foundation-plan.md` (architecture, downloads one by one, Chinese level route, Greetings content, public distribution) and the approval checkpoint recorded in `docs/STATUS.md`.

## Content track (parallel, from 2026-12-19) and Phase 9 preparation
- **Content track:** 20 draft passages exist (pending). Continue in `curriculum/reading/`; approval needs human reviewers (`docs/CONTENT_REVIEW.md`). It runs in parallel with engineering and gates any content release, not any engineering phase.
- **Phase 9 foundation (reuse, no new architecture):** the passage/sentence model is the transcript (`sentence` rows ordered, `para_no`); a recording attaches to a passage or sentence by id; vocabulary references and the lexeme-linked saved/FSRS path already exist for dictation targets; the review tool's facet model extends with an `audio` facet; the reading pack gets schema v2 (audio references, grammar references, `explanationVi`) in the same pack kind. Offline-first and local-only user data hold; **decisions needed before coding (each needs approval):** audio route (Android on-device TTS for en and zh-TW versus recorded audio with a licence), storage budget, and whether any new permission is needed (microphone for pronunciation practice; **no INTERNET**).
- **Phase 9 implemented 2026-12-19 (slices A–G; uncommitted; physical device and TalkBack NOT RUN).** Decisions taken: audio route = platform TTS first plus a separate `audio.sqlite` pack kind (reading schema v1 untouched, so no reading v2 was needed for audio); microphone only on an explicit Record tap; no INTERNET. See `docs/LISTENING.md`, `docs/DICTATION.md`, `docs/AUDIO_PACKS.md`. Phase 10 is **not started**.

- **Phase 10 implemented 2026-12-20 (slices A-H; uncommitted; physical device and TalkBack NOT RUN).** Grammar pack kind, 30 pending drafts, exercise engine, Mistake Notebook, grammar mastery with separate scheduling, Daily Plan v2, learner-context snapshot for Phase 12. See `docs/GRAMMAR.md`, `docs/EXERCISES.md`, `docs/PLAN_AND_MISTAKES.md`. **Content is not release-ready (0 approved).** Phase 11 followed (below); Phase 12 (adaptive learning, placement, AI) is not started.
- **Phase 11 implemented 2026-12-21 (slices A-H; uncommitted; physical device and TalkBack NOT RUN).** Curriculum pack kind, Learning Path Engine v1 (configurable minutes and priorities, no fixed 60/40), unit navigation and unit checks, one copy-only installer with recovery and a Content packs screen, 10 pending draft units. **0 approved.** See `docs/CURRICULUM.md`. Phase 12 is **not started**.
- **Phase 12.1 implemented 2026-12-22 (local commit, not pushed; physical devices NOT RUN).** Optional AI foundation: providers, minimal context, checked task contracts, model import, separate network build. Moved ahead of adaptive learning at the owner's request. Phase 12.2 is not started; its proposed first step is measuring one model on a real phone (`docs/AI.md`).
- **Phase 12.2 readiness prepared 2026-12-22.** Scope proposal in `phase-12.2-scope.md`; the start depends on a phone test and human ratings, both missing.
