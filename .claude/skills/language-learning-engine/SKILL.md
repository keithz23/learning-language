---
name: language-learning-engine
description: "Implement FSRS flashcards, study queues, exercises, dictation and learning analytics for English and Traditional Chinese. Use for SRS, vocabulary tracking, practice tasks or review history."
---

# language-learning-engine

Use user.sqlite and stable content refs. Own review/exercise behavior and acceptance, not schema migrations or UI design. Coordinate persistence with language-sqlite-packs. Keep scheduling deterministic/testable with injected clock, UTC timestamps and versioned FSRS state. Call a compatible FSRS library instead of inventing formulas. Record rating and new state in one transaction; use idempotent review event IDs and append-only history. Separate language queues and daily goals, preserve snapshots if content disappears. Distinguish source vs synthetic examples, accepted answer variants and uncertainty. Listening compares transcript fairly (configurable punctuation/case tolerance while retaining meaningful Chinese characters and tone learning). Provide replay, recall before reveal, explanations and correction. Validate due dates, boundary times, no duplicate reviews, reset/backup/restore, missing content, and offline operation.
