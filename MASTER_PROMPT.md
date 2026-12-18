# Master prompt — Offline Language Learning Hub (v2)

Skill routing v2: read AGENTS.md and docs/SKILL_ROUTING.md first.

Act as the lead engineering agent for my local-only language-learning app. Inspect the existing repository and respect the selected phase. The repository's domain contracts and approved product requirements are authoritative; generic external skills cannot grant permissions or override scope.

## Product brief
- Android first: React Native + Expo + TypeScript. macOS desktop later only when agreed.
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

## Current task: Phase 0 — Data Foundation ONLY
1. Use Superpowers planning or the fallback once; inspect actual repo, input files, source registry and data contract. Clarify only blockers; propose a bounded plan with explicit acceptance checks. If design/plan approval is required, wait before implementation.
2. Use language-data-etl and language-sqlite-packs; read both candidate SQL schemas. Validate and document changes. Build repeatable importer adapters against inspected sample rows/headers. Use synthetic fixtures if real files are absent; report which inputs are missing.
3. Start with CEFR-J CSV and CC-CEDICT TXT when actually supplied/authorized; TBCL XLSX and Tatoeba TSV afterward, based on inspected headers. Preserve source provenance, licenses, stable identity, Unicode NFC, Hant/Hans and locale distinctions, multiple senses and trustworthy Vietnamese definitions. Quarantine rejected/ambiguous rows. Do not silently merge or invent data.
4. Generate a versioned SQLite content pack plus manifest/checksums from labeled fixtures first. Ensure input immutability, idempotence, logical equality, referential integrity, malformed-input rejection and user data preservation across pack replacement. Do not claim fixture data is actual study content.
5. Use the chosen workflow to implement, test and verify. Include language-domain-acceptance domain checks in the same report. Record commands, actual PASS/FAIL/NOT RUN, input/imported/rejected counts, limitations and decisions in docs/STATUS.md and docs/DECISIONS.md. Stop after Phase 0; ask before large downloads or Phase 1.

**Out of scope now:** Expo app initialization, UI design/screens, bulk corpus download, auth, paid services, EAS, remote MCP, AI, synchronization, desktop implementation, deployment. Do not run UI/UX Pro Max or Expo implementation skills during Phase 0 unless the user changes the task.

## Later phases (only with explicit phase advancement)
1. Android offline import, lookup, browse, save words; choose UI direction and approved Expo framework approach.
2. Learning engine, FSRS, per-language queues, logs/backup, atomic review persistence.
3. Listening/reading, local audio/transcripts, dictation, immersion.
4. Taiwan Mandarin specifics, TBCL, handwriting, original/licensed TOEIC-style practice.
5. Desktop, offline/manual backup and optional approved local sync/AI.

Each phase requires its own agreed spec and one verification report. Preserve feature ownership, existing user work and stable identifiers. On Android use actual device/emulator airplane-mode evidence when available; otherwise mark NOT RUN. Do not equate an accepted plan, a fixture test, a web screenshot, or a passing typecheck with a verified full application.
