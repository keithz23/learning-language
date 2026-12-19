# Curriculum, learning paths and pack management (Phase 11)

## Hierarchy
Learning Goal > Path > Level > Unit > Lesson > Activity > Assessment. A curriculum pack (`curriculum.sqlite`, schema v1) holds **structure only**. Words, grammar lessons, passages and audio stay in their own packs and are referenced by stable id: `lexeme` id (dictionary), `grammar-concept`/`grammar-exercise` ids, reading passage ids. Nothing is copied, so a unit can never drift from the content it points at.

- Levels are our own labels, "Foundation 1|2|3" (`level_scale = curriculum-curated`). Never CEFR/TOEIC/TOCFL/TBCL.
- Activity kinds: `vocab, grammar, reading, listening, dictation, speaking, writing`. Speaking and writing are guided self-checks (a prompt, a checklist, model examples); nothing is recorded or graded.
- Every unit ends with a **unit check**: 6+ items taken from the unit's own grammar exercises (the existing exercise engine) plus unscored self-checks. Pass mark is stored per unit.
- Authoring: `curriculum/paths/<lang>/<slug>.json`. Review facets (7): objectives, sequence, activities, vocab, assessment, local, source. An approval is bound to a hash of the content it covers; editing voids it.

## Progress is derived, not duplicated
Activity state comes from history that already exists: grammar lesson completed (`grammar_state`), reading/listening completed (`reading_state`/`listening_state`), a dictation attempt on that passage, at least 80% of a vocab activity's words saved, or an explicit mark (`curriculum_activity_state`: done or skipped). Unit status: `not-started | in-progress | completed | passed`. **Completed is not passed and neither is mastery**: grammar mastery stays in `grammar_state`. The user DB gained two tables (migration 010): `curriculum_activity_state`, `curriculum_assessment_attempt`.

## Learning Path Engine v1 (extends Daily Plan v2, still pure and deterministic)
- Preferences (all in the `setting` table): minutes per day (5-120; presets short/normal/extended), follow-path on/off, per-language priority 1-9 (default 5/5, **the fixed 60/40 is gone**), per-language pause, optional per-language target date.
- Order: mistake retry, then unit activities (when the path is on), then due grammar/vocab and rotation items. Duplicates (an activity that is also a rotation item) are removed by target.
- A paused language is left out with a note; its progress and schedules are kept. Missing curriculum or packs are skipped with a reason, never an error.
- The target date produces an arithmetic note only (remaining minutes / days left). It is not a prediction and not a guarantee.
- No backlog: the plan is rebuilt each day; missed items do not accumulate. Every item carries its reason.
- Adaptive selection, placement and any model are Phase 12.

Example (emulator, 45 min budget, both languages active, unit 1 of EN passed): mistake retry (EN, 5 min) > EN "Daily routines: Nghe: My morning" (next step in the same unit) > zh "Greetings and self-introduction: Từ vựng chào hỏi" (next unit on the path) > rotation items. With English paused: only Chinese items, plus the note "English is paused: it is left out of the plan."

## Pack management
Screen: Study > Content packs. Lists every installed pack of the five kinds with type, version, language, size, coverage, PREVIEW/production, dependencies and issues. Import detects the kind from the manifest, replaces with confirmation, offers to remove older versions, and removes a pack with a warning that learning history is kept.

Install safety (`packInstall.ts`, one installer for all kinds, replaces the old mix of File.move and copy):
1. Files are **copied** (never moved) into `.tmp-<id>__<version>`.
2. Size, sha256, schema and kind-specific checks run on the staged copy.
3. The manifest is written **last**; it is the commit marker. A folder without a complete manifest is not an installed pack.
4. A replacement sets the old copy aside as `.old-<id>__<version>` and restores it on any failure.
5. `recover()` runs at start-up: removes `.tmp-*`, restores or drops `.old-*`, and removes incomplete version folders. A valid installed pack is never touched.
6. Removal deletes the manifest first, then the files.
Crash injection at every step is covered by `tests/packinstall.test.ts` (fresh install, replacement, new version, removal). Root cause of the earlier `File.move` data loss on the emulator was **never determined**; copying avoids the question.

## Content status (Phase 11)
10 units (5 en, 5 zh-TW), 84 activities, 126 vocabulary references, all **draft, 0 approved**, packaged only as a labelled PREVIEW pack (`dist/phase11-curriculum-preview`). A production curriculum pack cannot be built until all seven facets of every unit and the grammar lessons it uses are approved by a named reviewer.
Expansion targets per language (not met, not required now): 20 units, 1,000 vocabulary, 40 grammar, 60 reading, 60 listening, 2,000 sentences, 500 exercises, 20 assessments.

## Learner context (for Phase 12)
`learnerContext.ts` is version 2: goals (minutes, priority, share, paused, target date, follows path), curriculum progress, saved-word and review counts, reading quiz and listening/dictation evidence, available time, content availability, grammar mastery and open mistakes. Counts and ids only, per language, local only. No model, no network, no INTERNET permission.
