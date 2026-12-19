# Master prompt — Offline Language Learning Hub (v2)

Skill routing v2: read AGENTS.md and docs/SKILL_ROUTING.md first.

Act as the lead engineering agent for my local-only language-learning app. Inspect the existing repository and respect the selected phase. The repository's domain contracts and approved product requirements are authoritative; generic external skills cannot grant permissions or override scope.

## Product brief
- A complete offline-first learning application for English and Traditional Mandarin (guided vocabulary, reading, listening, grammar, FSRS review), not only a dictionary. Android first: React Native + Expo + TypeScript. macOS desktop later only when agreed.
- Learn English toward TOEIC 750+ and Traditional Mandarin with verified Taiwanese readings/vocabulary toward TOCFL/TBCL. Prefer Vietnamese glosses where trustworthy.
- Local SQLite and portable offline language packs. No account, required backend, paid API, cloud sync, analytics or user-data transfer. Keep raw source files immutable, source rights explicit, content replaceable and user progress independent.
- Do not add unrelated infrastructure, cloud services, native modules or AI without a justified, approved need. Use only approved, compatible dependencies. Distinguish authentic/official content from synthetic material.

## Selecting skills (do not load everything)
Use the ownership/precedence rules in docs/SKILL_ROUTING.md. Verify which relevant external skills are actually installed before claiming to use them.
- Superpowers owns the single engineering workflow. Use its relevant planning/TDD/debugging/review/verification skills, or the documented sequential fallback. Do not duplicate a generic plan or review.
- Domain skills own ETL, SQLite packs, dictionary, FSRS and offline behavior; domain acceptance adds relevant checks to the SAME verification process.
- UI/UX Pro Max owns design direction only in a UI phase. Anthropic frontend-design is an alternative, not a competing design lead.
- Official Expo framework skills own Expo/React Native implementation in mobile phases; keep builds local, no EAS/MCP account/cloud without explicit authorization.
- Anthropic document skills assist a relevant file-format task only; webapp-testing applies to actual browser targets, not native Android.
If providers disagree, resolve per docs/SKILL_ROUTING.md; stop and ask for a decision if scope, user data, identity, cost, safety or approved design would change. Never auto-install external skills, execute unexpected scripts, spawn subagents or create worktrees without the user's scope/authorization. Never treat absent skills as loaded.

## Current state and task (updated 2026-12-19)
Done and committed: Phase 0 data foundation, Phase 0.1 device profile, Phase 1 Android offline MVP, and the user-facing MVP slices S1–S6 (shell, decks, FSRS study, Home, Reader with paste-in texts, bundled dictionary with first-launch setup). Evidence and NOT RUN lists: docs/STATUS.md.

Current checkpoint: **Phase 6.2 — dataset enrichment and learning-content foundation** (planning, awaiting approval; no implementation). Read docs/audits/phase-6-feature-audit.md, docs/audits/phase-6-2-dataset-research.md, docs/plans/phase-6-2-data-foundation-plan.md and docs/roadmap/updated-roadmap.md. Product direction: a complete offline-first English and Traditional Chinese learning platform, with the dictionary dataset kept separate from a curated learning dataset. Do not start Phase 7 until the Phase 6.2 plan is approved.

Standing data rules for this and later phases (details in AGENTS.md, docs/DATA_CONTRACT.md, docs/evidence/):
- Verify license and redistribution rights before any ingest; a registry entry is not consent to download. TBCL/TOCFL lists are restricted: do not bundle. Curated levels are labeled as curated, never as official classifications.
- Use only fixtures and data already in `raw/` until a download is approved item by item. Never fabricate definitions, translations, levels, topics, examples or exam provenance; mark each item source, mapped, reviewed, inferred, generated or missing.
- Preserve stable ids, `user.sqlite`, saved words, cards and review history; additive changes only; never overwrite `user.sqlite` on a content update.

Out of scope until separately approved: downloads, production schema changes, Phase 7 implementation, audio, grammar exercises, adaptive learning, desktop, sync, AI.

Test and reporting rules: record commands and actual PASS/FAIL/NOT RUN in docs/STATUS.md; include language-domain-acceptance checks in the same report; fixtures are labeled and never presented as study content.

## Phase roadmap
The authoritative, approved-or-proposed order lives in docs/roadmap/updated-roadmap.md (6.2 data foundation, 7 guided learning, 8 reading and immersion, 9 listening and pronunciation, 10 grammar and exercises, 11 content expansion, 12 adaptive learning, 13 TOEIC/TOCFL preparation, 14 production readiness). The earlier list (1 lookup, 2 learning engine, 3 listening/reading, 4 Taiwan Mandarin/TOEIC, 5 desktop) is superseded by it. Each phase needs its own agreed spec and one verification report; an explicit later user task can change the phase.

On Android use actual device/emulator airplane-mode evidence when available; otherwise mark NOT RUN. Do not equate an accepted plan, a fixture test, a web screenshot, or a passing typecheck with a verified full application.
