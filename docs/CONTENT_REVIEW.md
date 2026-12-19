# Content track: draft reading passages and how to review them

Goal: a repeatable path from an original draft to an approved reading pack, on the existing machinery (DATA_CONTRACT, `docs/SOURCES.json`, `curriculum/`, `etl/review.py`, `etl/reading.py`). There is no second format: `etl/content.py` is the authoring/review layer in front of the reading pack builder.

## Where things live
- Drafts: `curriculum/reading/<en|zh>/<slug>.json` (one passage per file, committed). Starter batch: 10 English + 10 Traditional Chinese beginner passages, 4 questions each (mcq, tf, vocab-in-context, cloze), Vietnamese translation of every sentence, 4–6 vocabulary references each. **All 20 are `pending`: nobody has reviewed them.**
- Format (validated by `etl.content.validate`): title, summary, topic slug (+ English/Chinese topic titles), curated level (`levelScale reading-curated`, curation label `Reading (curated)`, level `Beginner 1` or `Beginner 2`; never CEFR/TOCFL/TBCL/TOEIC wording), `generation` (method, tool, date, note: how the draft was made), paragraphs of `{text, vi}` sentences, `vocab` (`surface`, `headword`, optional `pos`/`hint` to pick between homographs, `lexemeRef` filled by resolve), `questions`, `reviews` (six facets), and optional reserved fields `grammar` (`slug`, `note`), `audio` (`{status: none|planned}`), question `explanationVi`. Reserved fields are validated but **not packed yet** (reading.sqlite v1 has no table for them; Phase 9/10 decide).
- Provenance: AI-assisted drafts are recorded as `generation.method = ai-assisted-original`. They are never `source` evidence and never auto-approved. The source release is `project-original-drafts`; its distribution licence is for the project owner to set before any release.

## Commands
```bash
python3 -m etl.cli content validate --dictionary processed/phase0-real-device/20261219   # structure + every vocabulary reference
python3 -m etl.cli content resolve  --dictionary processed/phase0-real-device/20261219   # fill lexemeRef; lists ambiguous/missing words
python3 -m etl.cli content coverage                                                     # drafts/approved/in-review per language and topic
python3 -m etl.cli review-server --dictionary processed/phase0-real-device/20261219     # http://127.0.0.1:8765/reading  (loopback only)
python3 -m etl.cli content build --dictionary processed/phase0-real-device/20261219 --pack-id reading-original   # production: only fully approved drafts; exit 3 if none
python3 -m etl.cli content build --preview --pack-id reading-draft-preview ...          # UNREVIEWED drafts, labelled fixture, for sideloading only
```

## Reviewing (the tool at `/reading`)
1. Enter your name (letters, digits, space . _ @ -). Nothing is saved as a decision without it.
2. Open a passage. Read it as a learner would. Fix text or the Vietnamese directly in the boxes and press **Save edits**: any edit sets the touched part back to *pending* and records who edited, so edited text is never approved by accident.
3. Decide **each of the six parts** separately: approve, needs correction, reject, or reset.
   - **text**: natural, correct, beginner-appropriate, daily-life, nothing offensive or copied from a source.
   - **translation**: each Vietnamese sentence is accurate and natural (watch sister = chị/em, formal/informal address).
   - **vocab**: each highlighted word is the right dictionary entry (check the candidate shown: part of speech and gloss). Words flagged ambiguous/unresolved block approval.
   - **questions**: exactly one right answer, the key is right, the explanation is true and points at the text, no trick wording.
   - **labels**: Beginner 1 vs 2 and the topic fit. These are curated labels, not an official level.
   - **source**: provenance and licence line are accurate for how the draft was made.
4. A passage is *approved* only when all six parts are approved (the list shows pending / in-review / needs-correction / rejected / approved).
5. Approved passages go to a pack with `content build` (no preview flag). Pending, rejected and needs-correction passages are skipped and listed.

## Rules that are enforced by code
- A production pack contains only fully approved drafts; with none approved the command exits 3 and builds nothing. The reading schema itself cannot store a non-approved passage and the app re-checks it.
- A `--preview` pack is a fixture, non-redistributable, review line "UNREVIEWED DRAFT (preview only)", refused by `--require-real` and by the app's bundling gate. It is for sideloading onto a test device; the app labels the passage and its translations "UNREVIEWED".
- The app is not told these are official levels; labels read "Reading (curated) Beginner N".
- A qualified Traditional Chinese (Taiwan) reviewer and a Vietnamese reviewer are needed before any approval; the tool does not check that.

## Audio review (Phase 9)
Audio drafts (`curriculum/audio/<lang>/<slug>.json`) are reviewed at `/audio` in the same review tool: listen to each clip next to its sentence and approve the **audio** and **license** facets with your name. Only recorded audio can reach a production pack, and only when both facets are approved; machine-generated audio is never approved into production (`docs/AUDIO_PACKS.md`). No audio draft exists yet.

## Grammar review (Phase 10)
Tool: the same review page, `/grammar` (`python3 -m etl.cli review ...`). Facets: explanation, examples, exercises, vocab, labels, source; approving stores a content hash and editing voids it. Build: `python3 -m etl.cli grammar build --dictionary <dir> --reading-pack <dir>` (production refuses until every concept is approved) or `--preview` for the labelled preview pack.
Reviewer checklist per lesson: Vietnamese is natural and correct; the rule is stated correctly with its exceptions; negative examples are really wrong and labelled; every accepted answer is listed and no wrong answer is accepted; the Taiwan usage note (zh) is accurate; distractor tags describe a real mistake. Points the drafts flagged for a human decision: English conditionals (were/was, mcq-1 distractors), tags `continuous-for-habit` and `for-since`, deliberate wrong-form distractors ("wills", "cans"), Vietnamese in present-continuous (`Họ không đang xem TV`) and future-forms (will vs going to), the SVA "A and B" exception, present-perfect "just/recently" omitted; Chinese: 是 before adjectives (neutral sentences only), 地/得 vs everyday 的, 不 vs 沒 for past events, 不很, 幾 vs 多少, measure word 支 for phones and the 兩 rule, and the Taiwan notes (怎麼賣, 不用了, 可是/不過, 對, 比較, 星期/禮拜, 啦/喔).

## Curriculum unit review (Phase 11)
Tool: the review page `/curriculum` (`python3 -m etl.cli review ...`). Facets: objectives, sequence, activities, vocab, assessment, local, source. An approval stores a hash of the covered content; editing the file afterwards makes that facet read as pending again. The page also shows the reference check: whether each grammar lesson a unit uses exists, is approved, and contains the exercises the unit check points at. **A unit is not usable in a production pack unless the unit and the grammar it references are both approved.** Structural validation is not a linguistic or teaching approval. Nothing is auto-approved; AI-assisted drafts stay pending until a named person approves each facet.
Reviewer checklist per unit: objectives are achievable by the listed activities; the order builds (prerequisites make sense); the minutes are realistic; the word list matches the unit theme and each resolved word is the intended sense; the unit check tests what the unit teaches and has no ambiguous contraction answers; speaking/writing prompts and model answers are natural; Vietnamese is natural; Taiwan usage (zh): 您/你, 禮拜/星期, 二/兩, 元, 搭/騎, 捷運 are described correctly; no official-level claim anywhere.
