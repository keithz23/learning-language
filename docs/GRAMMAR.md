# Grammar curriculum, packs, mastery (Phase 10)

Owner: `language-learning-engine` (behaviour), `language-sqlite-packs` (schema). Companion docs: `EXERCISES.md` (engine and normalization), `PLAN_AND_MISTAKES.md` (daily plan, Mistake Notebook).

## What exists
- **30 draft lessons**, 15 English and 15 Traditional Chinese (Taiwan), in `curriculum/grammar/<lang>/<slug>.json`. Every lesson: stable concept id, prerequisites, objectives, a context passage, a Vietnamese explanation, rules, positive and **negative (labelled)** examples, common mistakes, exceptions, related vocabulary (resolved to dictionary ids), related reading passages and 8-9 exercises with Vietnamese explanations. zh lessons carry a Vietnamese Taiwan-usage note.
- **All 30 are `pending`.** They were written with AI assistance. Nothing is reviewed, so a production pack cannot be built (the builder exits with "skipped (not approved on every facet)"). They ship only in a labelled **preview** pack (`fixture: true`, every concept `review_status = 'preview'`, "UNREVIEWED draft" shown on every lesson and library row).
- Levels are our own scale `grammar-curated` with labels Foundation 1-3 and the curation label "Grammar (curated)". The validator refuses any CEFR/TOEIC/TOCFL/TBCL/HSK/IELTS/TOEFL wording anywhere in a draft.

### English roster
articles, parts of speech, sentence structure, present simple, present continuous, subject-verb agreement, prepositions of time/place, past simple, future forms, modal verbs, comparatives/superlatives, present perfect, passive voice, conditionals, relative clauses.
### Chinese roster
basic sentence order, 是, 有, 不, 沒, 嗎 questions, question words, measure words, time expressions, location 在, 的 (possessive), 地/得, 了/過/著, comparisons (比 / 沒有 / 一樣), common patterns (因為...所以, 如果...就, 雖然...但是, ...).
Chinese drafts are checked against a list of Simplified-only characters; Simplified is never converted.

## Pack kind `grammar` (new; reading, audio, learning, dictionary packs are unchanged)
`grammar.sqlite` + `manifest.json` (`packKind:"grammar"`, formatVersion 1, schemaVersion 1). Same trust model as reading and audio packs: builder + validator in `etl/grammar.py`, schema equality, sha256 + size, `gr_meta` must match the manifest, **a production pack may hold approved concepts only**, a preview pack is a fixture. The app re-checks the production rule at install (defence in depth). Schema: `data/schema/grammar.sql` (concept, prerequisite, example, mistake, exercise, concept_vocab, concept_passage).
Commands: `python3 -m etl.cli grammar validate|resolve|coverage|build|check-pack`; preview: `grammar build --preview ...`.

## Review (reuses the existing review tool at `/grammar`)
Six facets per lesson: `explanation, examples, exercises, vocab, labels, source`. Approving a facet stores a **content hash**; editing the content afterwards voids that approval (it reads as pending again). A lesson is approved only when all six are approved; vocabulary approval refuses unresolved words. Reviewer notes for the first drafts are listed in `docs/CONTENT_REVIEW.md` (Grammar review).

## Lesson flow (app)
Context -> Explanation -> Guided practice -> Active recall -> Application -> Review. Each answer is stored once in `exercise_attempt`. Retrying a missed item is practice and is **not** counted again for rating or mastery (first attempt only). Related vocabulary opens the existing dictionary lookup; related passages open Read/Listen.

## Mastery (per concept, per language)
`not-started / learning / needs-review / practiced / demonstrated`. **Lesson completion is not mastery.**
| Level | Rule (`grammarMastery.ts` THRESHOLDS) |
|---|---|
| practiced | lesson completed, >= 8 machine-graded answers, last 10 >= 70% |
| demonstrated | completed, >= 20 machine-graded answers on >= 3 different days, last 10 >= 90%, FSRS stability >= 21 days, not due, no unresolved repeated mistakes |
| needs-review | was practised and (review due, or unresolved repeated mistakes, or last answers < 60% with n >= 3, or untouched > 30 days) |
| learning | touched, none of the above |
Self-assessed answers never count (`graded='self'`).

## Scheduling policy and why it is separate
Vocabulary FSRS schedules one card per word. A grammar concept is practised as a *set* of mixed exercises, so one rating per set is the honest unit. Grammar therefore uses **the same ts-fsrs algorithm and `SCHEDULER_VERSION`** but its own tables (`grammar_state`, `grammar_review_log`) and `enable_short_term: false` (whole-day intervals; a lesson is not re-drilled in minutes). The vocabulary `card` and `review_log` tables are not touched. Rating per set from machine-graded answers: < 60% Again, 60-79% Hard, >= 80% Good; **Easy is never automatic**. A set done before the due date is extra practice: it updates "last practised" but does not reschedule. Due grammar enters the daily plan (max 2 per language per day).

## Future AI compatibility (Phase 12; nothing runs now)
`app/src/lib/learnerContext.ts` returns a versioned, per-language snapshot (mastery per concept, open mistakes with expected/given/category/concept id/lexeme id). It is pure and local. There is no model, no network and no INTERNET permission in Phase 10. Stable concept ids, exercise ids, lexeme ids and passage ids are the join keys a later grammar explainer, mistake analyser, writing-feedback or conversation feature would use. Any future use must ask the user before data leaves the device. Adaptive recommendations and placement are Phase 12 and are not started.
