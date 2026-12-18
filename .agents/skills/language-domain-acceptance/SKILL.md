---
name: language-domain-acceptance
description: "Supply domain-specific acceptance evidence for language data, learning, offline Android and versioned packs. Use at phase verification gates alongside the chosen engineering workflow; not a standalone generic test or review workflow."
---

# language-domain-acceptance

Read the task's approved contract and docs/STATUS.md. Add relevant domain checks to the one existing Superpowers or fallback verification report. Check source provenance/licenses, fixture vs real data, canonical records and missingness, Hant/Hans and locale/reading correctness, stable IDs/idempotent ETL, FKs, pack hashes and malformed input, schema/pack replacement that preserves user data, separate language queues and review consistency, offline runtime including device evidence. Select applicable checks only. Report actual PASS/FAIL/NOT RUN, command/input/evidence, reproducible blockers and scope; don't duplicate generic lint/TDD/review already owned by the workflow. A fixture PASS cannot establish real dataset or Android PASS.
