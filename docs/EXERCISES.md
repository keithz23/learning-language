# Exercise engine and normalization (Phase 10)

Pure TypeScript, deterministic, offline: `app/src/lib/exerciseEngine.ts` (no AI grading anywhere). UI: `app/src/components/ExercisePlayer.tsx`. Tests: `app/tests/exerciseengine.test.ts` (15), including a cross-check that **every committed draft exercise parses, accepts its own answers and rejects a non-answer**.

## Types
| Type | Learner does | Valid alternatives |
|---|---|---|
| mcq | picks one choice (display order shuffled, stable per exercise) | exactly one correct; wrong choices may carry an authored `tag` |
| fill | types the blank (exactly one `____`) | `answers[]` |
| order | taps tokens into a sentence | every permutation in `answers[]` (case/punctuation per rules below) |
| error-id | taps the wrong word | `wrong[]` indices |
| error-fix | retypes the corrected sentence | `answers[]` |
| match | pairs 3-6 items | one pairing; right column never left in authored order |
| transform | rewrites a sentence | `answers[]`, **or** self-assessed |
| construct | builds a sentence from given words | `answers[]`, **or** self-assessed |
Stages: guided / recall / application. A lesson needs >= 5 exercises, all three stages and >= 3 types (validator).

## Normalization (what counts as "the same")
**English**: Unicode NFKC, lower-case, `. , ! ? ; : " ( )` ignored, repeated spaces collapsed, curly quotes straightened. Contractions equal their long forms **only** for: n't = not (can't/cannot = can not, won't = will not, shan't = shall not), 'll = will, 're = are, 'm = am, 've = have, 'd = would, and 's = is after he/she/it/that/there/here/what/who/where/how. Everything else is exact (so "he's" is not accepted for "he has" unless the author lists it). Spelling is otherwise exact.
**Chinese**: NFKC, **all** spaces and punctuation ignored, characters compared exactly. **Simplified is never converted** to Traditional: a Simplified answer is wrong.
## Categories (deterministic; no causes inferred)
`correct`; an authored mcq `tag` or an authored common-mistake `wrong` string that matches; `blank`; `near-miss` (edit distance 1, normalized length >= 4); `wrong-word-chosen` (error-id); `incorrect`; self-assessed: `self-partly`, `self-no`.
## Open-ended answers
Only `transform` and `construct` may be self-assessed (`selfAssess:true`). The learner sees model answers and a Vietnamese checklist, then judges themself (matches / partly / not right). Outcome has `graded:"self"`: it is stored, shown, and can enter the Mistake Notebook, but it **never counts toward mastery or scheduling**. The app does not claim to have evaluated free writing.
## Limits (honest)
English near-synonym answers outside the authored list are marked wrong (the author must list alternatives). Chinese word-order variants must be listed. No partial credit. Typos beyond one edit are "incorrect". Match uses tap-to-pair, not drag.
