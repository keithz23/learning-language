# Roadmap (proposal, awaiting approval) — revised 2026-12-19

Basis: `docs/audits/phase-6-feature-audit.md`, `docs/audits/phase-6-2-dataset-research.md`, `docs/plans/phase-6-2-data-foundation-plan.md`, `docs/evidence/source-license-evidence-2026-12-19.md`. Once approved this replaces the phase list that used to be in `MASTER_PROMPT.md`. Nothing below Phase 6.2 is started.

**Product direction.** A complete offline-first English and Traditional Chinese learning application: guided vocabulary, reading and immersion, listening, grammar and exercises, FSRS review. Not merely a dictionary and flashcard app. The dictionary dataset and the learning dataset are separate.

**Principles.** Finish half-built work before adding areas. Show only verified content. No cloud, accounts, paid APIs. Every download and every new dependency is approved separately. No dataset is bundled without verified redistribution rights. Curated levels are labeled as curated, never as TOCFL/TBCL/TOEIC.

## Order of work

| Phase | Theme | Delivers | Needs approval for | Depends on |
|---|---|---|---|---|
| **6.2** | **A–C done 2026-12-19 (uncommitted); starter lists await human review.** Dataset enrichment and learning-content foundation | Slices A–C (no downloads): English topic tags recovered from raw CEFR-J, learning-pack schema/builder/validator on fixtures, reviewed English starter lists. Then, one approval each: English definitions (Open English WordNet), Vietnamese and example probes, MOE verbatim reference layer, enriched pack rebuild with compatibility proof | each download; the Chinese level route | — |
| **7 / 7.1** | **Guided Learning (implemented 2026-12-19, uncommitted; 7.1 added text learning, credits, English definitions (94.2% of levelled words), review tool, starter-pack pipeline, bundled-pack support, APK; NOT complete: 0 of 475 starter entries approved, device NOT RUN; see STATUS)** | Level choice and new-words-per-day in onboarding, browse without typing (English by level, part of speech, reviewed topics), guided "learn new words" sessions from the learning pack into the existing deck/FSRS path, Home that is useful with no saved words, credits screen, Library filter, verification debts | none new if 6.2 A–C are done; meanings and Chinese depend on later 6.2 slices | 6.2 A–C |
| **8** | **Reading and Immersion** | `.txt` import (document picker already installed), English reading on device, sentence bank and examples (Tatoeba, if approved), graded reading material only from licensed or user-supplied texts, "learn words from this text" | Tatoeba download; any bundled text needs a license reading | 6.2, 7 |
| **9** | Listening and pronunciation | Decide the audio route first (OS speech versus licensed recordings), then playback, repeat, transcripts, dictation | audio source or TTS dependency; storage budget | 8 |
| **10** | Grammar and exercises | Grammar points and cloze/multiple-choice built only from verified sentences | grammar source | 8 |
| **11** | Educational content expansion | More topics and levels; Chinese levels via a permitted route (permission, or user-supplied local import as a non-redistributable pack, or independently curated and labeled as such); Kaikki IPA; Octanove duplicate policy | permission/downloads/license review | 6.2, 7 |
| **12** | Adaptive learning | FSRS parameter fitting from the learner's history, smarter daily plan | none new; needs review history | 7 |
| **13** | TOEIC and TOCFL preparation | Original or licensed practice only; no TOEIC/TOCFL provenance claims without a source | content source and legal review | 9–11 |
| **14** | Production readiness | Physical-device and TalkBack passes, backup/export, license compliance and credits, store-size strategy, signed release | signing keys, store accounts | all |

Phase 12 can move earlier if review history accumulates; adaptive scheduling of empty content has no value, so it follows content.

## What stays out until its source exists

Chinese levels and topics, Vietnamese glosses, TOEIC lists, graded texts, audio. English topics exist only for CEFR-J thematic tags (2,157 of 7,799 rows, nouns, A1–B2) and only after review.

## Not duplicated (works today, reused as is)

FSRS, decks, notes, daily goal and streak, Reader lookup and save, bundled pack setup, import and reset in Settings, stable ids, `user.sqlite`.

## Open decisions

See section 12 of `docs/plans/phase-6-2-data-foundation-plan.md` (architecture, downloads one by one, Chinese level route, Greetings content, public distribution) and the approval checkpoint recorded in `docs/STATUS.md`.
