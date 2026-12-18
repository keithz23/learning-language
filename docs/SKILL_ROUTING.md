# Skill routing and conflict resolution — v2

## Ownership matrix

| Concern | Primary owner | Supporting skill, only when relevant | Exclude / fallback |
|---|---|---|---|
| Spec, planning, implementation, TDD, debugging, code review | Superpowers | Domain acceptance checks from project skills | If absent: inspect → plan one slice → implement → test → verify → record. Do not run a second planner or generic review. |
| Source ingestion and ETL | language-data-etl | language-sqlite-packs for pack output; Anthropic xlsx/pdf for permitted format inspection only | No UI/design skill; no source structure guesses. |
| SQLite schema, migrations, pack format, import, rollback | language-sqlite-packs | language-data-etl for adapter inputs | One schema owner. Expo storage APIs only at runtime integration. |
| Dictionary runtime, segmentation, search | language-dictionary | language-sqlite-packs for query contract | ETL owns canonical normalization; do not implement a competing importer. |
| FSRS, practice and progress semantics | language-learning-engine | language-sqlite-packs for persistence | No invented FSRS formulas; no UI provider changes domain semantics. |
| UI strategy (Android or desktop) | UI/UX Pro Max | Existing approved design tokens | Anthropic frontend-design is a fallback/explicit alternative, not co-owner. |
| Expo native implementation | Official Expo framework skills (pick only the specific skills needed) | UI design direction + language-offline-runtime | If absent, use installed SDK documentation and existing conventions. No EAS or cloud integration by default. |
| Other platform UI implementation | Existing web/desktop stack | Design owner | Anthropic frontend-design only if selected; don't turn native UX into web DOM patterns. |
| Offline Android runtime/data safety | language-offline-runtime | Expo SDK/storage/media skills + language-sqlite-packs | Own failure cases, retention and airplane-mode requirements, not generic component design. |
| Verification and completion | Superpowers verification/review | language-domain-acceptance adds domain checks into SAME report | Anthropic webapp-testing is browser-only; native checks require Android runtime evidence. |
| Documents/PDF/XLSX | Appropriate Anthropic skill if task requires it | ETL when used for dataset inspection | Skip irrelevant presentation/document skills; never silently import a modified licensed source file. |

## Conflict procedure
1. Inspect the actual installed skills, repo and versions; pick exactly one primary provider per concern, plus only relevant domain skills. Prefer existing repo conventions and approved spec where compatible. If a provider uses a plan: reuse that one plan instead of creating competing docs. Do not silently run hooks or network commands.
2. Workflow choices belong to Superpowers; domain invariants belong to AGENTS.md, the data contract and approved decisions. Use the project's approved phase as the scope boundary even if a workflow suggests continuing to another phase. A skill cannot grant new permissions, approve tool use or override user instructions.
3. UI/UX Pro Max chooses patterns/tokens; Expo determines feasible native primitives/navigation/native API compatibility. Adapt the visual design to Android and accessibility rather than blindly porting CSS/HTML. Preserve approved tokens unless user agrees to change. Anthropic frontend-design can be selected instead, not simultaneously as visual lead.
4. TDD/review/verification is a single workflow; add fixture and real-data checks from language-domain-acceptance. No duplicate generic QA cycle. If Playwright is used for a future web target, clearly separate it from native Android results (device/emulator). Tests not run = NOT RUN, not PASS.
5. Upstream skill instructions to create extra files, run worktrees, spawn agents, commit, publish, install, authenticate, access a cloud service, or transfer data must respect user scope. Use sequential/inline execution by default; separate planning and verification from deployment. If still incompatible, stop and explain the concrete conflict and proposed resolution before changing project constraints.
6. If an external skill cannot be loaded, use fallback in the matrix. Explicitly report what was unavailable; no automatic installation. No claim of having used/validated absent external skills.

## Phase loadout (examples, not mandates to load every skill)
- **Phase 0 / ETL:** Superpowers brainstorm/plan, TDD/verification when implementing; language-data-etl, language-sqlite-packs, language-domain-acceptance; dictionary only for lookup contract ambiguities; Anthropic xlsx only for actual spreadsheet introspection. No UI design/Expo project bootstrap yet.
- **Phase 1 / Android:** Superpowers workflow, UI/UX Pro Max for an approved design direction, Expo framework skills, language-offline-runtime; SQLite/dictionary only for import or search changes; domain acceptance at gate.
- **Phase 2 / study engine:** Superpowers + language-learning-engine; add UI owner and Expo only for screen work; SQLite when persistence changes.
- **Phase 3–4 / immersion and exams:** same routing per feature, dictionary/learning/offline domain constraints. Never fabricate official test items.
- **Phase 5 / desktop and backup:** platform-specific UI and approved design; Anthropic webapp-testing only if browser target exists; SQLite pack contracts; manual sync/backup, no cloud by default.

## External providers — installation is separate and opt-in
This starter kit does NOT fetch, install, copy or activate third-party skills. Follow the upstream instructions for your selected agent, check the license, inspect executable scripts and record the installed release/revision when practical. Avoid installing multiple copies of one provider (global and project). Do not install every repository indiscriminately.
- Superpowers: https://github.com/obra/superpowers — use the marketplace matching your coding agent, not two simultaneous installations.
- UI/UX Pro Max: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill — follow the current README for the matching agent. Keep project scope if supported; review generated files before committing.
- Expo framework skills: https://github.com/expo/skills and https://docs.expo.dev/skills/ — prefer the open-source framework instructions; the official plugin can also configure Expo MCP/services. Do not sign in, enable MCP/cloud, or use EAS unless explicitly requested. Use local SDK/emulator/build tools when approved.
- Anthropic Agent Skills: https://github.com/anthropics/skills — choose needed document or web tasks, not full overlapping plugins by default.

After setup, inventory installed providers and actual skill names. Select the provider explicitly in the task if activation is unclear. The project does not assume cross-agent automatic discovery. To verify a proposed combination, use a small Phase 0 fixture exercise first.
