# Offline Language Learning Hub — repository instructions (v2)

## Product invariants
- Product direction (revised 2026-12-19): a complete offline-first English and Traditional Chinese **learning** application (guided vocabulary, reading and immersion, listening, grammar and exercises, FSRS review), not merely a dictionary and flashcard app. The dictionary and the learning content are separate datasets (see docs/DATA_CONTRACT.md); not every dictionary entry becomes a lesson item.
- Android first (Expo/React Native/TypeScript); macOS desktop later. Offline after import: no required network, accounts, backend, telemetry, cloud sync, or paid APIs.
- English for TOEIC learning; Traditional Mandarin (Taiwan/TOCFL/TBCL); Vietnamese explanations when reliable. Do not fabricate translations, exam provenance, regional readings or authentic examples.
- Replaceable content packs; separate writable user.sqlite. Preserve stable IDs, cards and review history; never overwrite user.sqlite on a content update.
- Raw datasets immutable; verify provenance/license, keep personal data and large corpora out of git; no bulk download without approval. No sending user study data/recordings to external services.
- **Restricted data:** do not bundle any dataset without verified redistribution rights. TBCL, the TOCFL word lists and third-party copies of them (e.g. ivankra/tocfl) are "all rights reserved" or unlicensed on the evidence read (docs/evidence/source-license-evidence-2026-12-19.md): not bundled. A user-supplied local copy is allowed only as a non-redistributable pack. MOE dictionary text (CC BY-ND) is shown verbatim only, never edited.
- **Levels and curation:** source levels stay source-specific (CEFR-J, Octanove, and TBCL/TOCFL if ever permitted). Independently curated lists are labeled as curated ("Starter (curated)") with their provenance and evidence class, never as official TOCFL/TBCL/TOEIC classifications, and are not derived from restricted lists. Keep provenance and attribution for every shipped row; every metadata item is source, mapped, reviewed, inferred, generated or missing, and only the first three are shown as fact.

## Read only what applies
- MASTER_PROMPT.md: current phase scope and goals; explicit later user task can change the phase.
- docs/SKILL_ROUTING.md: task-to-skill routing, precedence, fallback and upstream setup.
- docs/DATA_CONTRACT.md, docs/SOURCES.json, data/schema/*.sql: domain contracts and candidate schema.
- docs/STATUS.md and docs/DECISIONS.md: verified progress, open issues and approved decisions.
- docs/roadmap/updated-roadmap.md: current phase order; docs/audits/ (feature audit, dataset research) and docs/plans/ (current implementation plans); docs/evidence/ (license readings); docs/superpowers/specs/ (approved product and technical designs, including the user-facing MVP design that serves as the PRD).

## One owner per responsibility
- Superpowers: only primary engineering workflow (planning, TDD, implementation, debugging, review, verification).
- UI/UX Pro Max: primary visual/UX design direction in UI phases. Anthropic frontend-design is an alternative only when explicitly selected or Pro Max is unavailable; never combine competing primary design systems.
- Official Expo framework skills: React Native/Expo implementation and platform compatibility. Local build only; no EAS/MCP/account/cloud or paid features without approval.
- Six project domain skills: language-data-etl, language-sqlite-packs, language-dictionary, language-learning-engine, language-offline-runtime, language-domain-acceptance.
- Anthropic skills: scoped document/spreadsheet/PDF tasks and browser-only web testing as needed, not a second development workflow or Android test substitute.

## Collision and execution rules
1. Follow higher-priority instructions and explicit user scope, then project invariants and approved data/acceptance contracts. Apply the chosen provider only within its responsibility. Stop and clarify a conflict that would change scope, data identity, security, cost, user data or approved design.
2. Load docs/SKILL_ROUTING.md for selection. Announce the minimal selected skills and any unavailable ones. Never claim a skill is installed/loaded unless verified. If a provider is unavailable, use the concise fallback in routing; do not install automatically.
3. Inspect repo, git status and actual inputs. Preserve unrelated work; one plan and review pipeline per task, one schema owner. No mandatory extra plans, duplicated tests, or automatic subagent dispatch. Delegate or use parallel worktrees only when requested/authorized and actually supported.
4. Follow the phase gate. Use synthetic fixtures separately from actual content; never bypass approved data contract. Record meaningful architectural decisions, actual tests, blockers and limitations. No push, release, destructive action, external download/install or scope expansion without authorization.
5. For generic workflow, defer to Superpowers or its fallback; use language-domain-acceptance to add domain-specific checks to the SAME test/report. Do not run parallel generic review processes.

Paths: .agents/skills/<name>/SKILL.md (Codex); .claude/skills/<name>/SKILL.md (Claude Code). Other agents may explicitly read the project skills. Do not load duplicate copies from both folders.
