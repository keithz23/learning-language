# Dictation: comparison rules (Phase 9)

Implemented in `app/src/lib/dictation.ts` (pure, tested in `app/tests/dictation.test.ts`). No AI, no network, deterministic: the same transcript and answer always give the same result.

## English
- Unicode NFC; **case is ignored**; curly apostrophes and quotes are treated as `'`.
- **Punctuation is ignored** except an apostrophe or hyphen *inside* a word (`don't`, `well-known`). Whitespace is collapsed.
- **Numbers are compared as typed**: `3` is not `three`.
- **Contractions** (`don't`, `I'm`, `you're`, `I'll`, `I've`, `can't`, `won't`, …) are accepted written either way (`don't` = `do not`) and the result says so. Learner setting "Contractions: exactly as written" (key `dictation_contractions=strict`) compares as typed. Ambiguous `'s` (`it's`, `he's`) is never expanded.
- **Spelling must be exact.** A misspelling is a wrong word.

## Chinese (Traditional, Taiwan)
- Unicode NFKC; whitespace and all punctuation (full-width or ASCII) ignored; compared **character by character**.
- Word-level feedback comes from the expected sentence's word split (longest match in the dictionary); it is a study aid, not a linguistic claim.
- **Simplified is not Traditional.** A simplified character is wrong, with a note naming the Traditional form (looked up from the dictionary's own simplified forms). Only if the learner turns on "Simplified accepted" (`dictation_accept_simplified=1`) is a known simplified form accepted. It is never the default.

## Scoring and report
- Alignment: weighted edit distance on tokens (English words, Chinese characters); a substitution costs 3, an insertion or deletion 2, so matching words are kept and one replaced word reports as *wrong* rather than *missing + extra*.
- `accuracy` = matched tokens ÷ the larger of expected and typed token counts, whole percent. `correct` only if every token matches and the expected sentence is not empty.
- Report: **missing**, **wrong** (expected → written), **extra**, `focusWords` (expected words missed or wrong, deduplicated), and `notes`. Each result is saved to `dictation_attempt` with its attempt number, so a future explanation (Phase 12) can read structured mistakes without re-deriving them.
- Accuracy is a *typing* accuracy under these rules. It is not a pronunciation or listening-ability score.

## Flow
Listen (no text shown) → replay → type → Check, or Reveal (shows the sentence, counts no attempt) → diff → retry the sentence or continue → end of round: summary and "retry the sentences you missed". Focus words open the normal dictionary sheet, where a word is saved into the existing FSRS deck.
