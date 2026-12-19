# Phase 6.2 — Learning content foundation: design and implementation plan (proposal, awaiting approval)

Date: 2026-12-19. Evidence base: `docs/audits/phase-6-2-dataset-research.md` (sources, licenses, coverage, gaps). Nothing here is implemented. No download, schema change, or commit has happened. This plan supersedes the Phase 7 plan in `docs/plans/next-phase-implementation.md` until it is approved; that plan's data assumptions were partly wrong (see research doc, section 0).

**Goal.** Build the data foundation for guided learning: separate "dictionary" from "learning content", enrich with only verified sources, and produce a small, reviewed starter curriculum — without touching saved words, cards, review history, or existing identifiers.

**Quality over size.** The target is a few hundred reviewed English words and as many Chinese words as a permitted source supports, not tens of thousands.

## 1. Dataset architecture: dictionary versus learning

| | Dictionary dataset | Learning dataset |
|---|---|---|
| Purpose | search, lookup, tap-to-lookup | guided lessons, topics, starter paths, example selection |
| Scope | everything the sources give (135,352 lexemes today) | a curated subset; **never** required to cover every lexeme |
| File | `content.sqlite` (existing pack, schema 2) | new `learning.sqlite` (separate pack, "learning pack") |
| Build | existing ETL, additive adapters | new builder that reads the dictionary pack + reviewed curation files |
| License bearing | per-source rows in `source_release` | its own `source_release` rows plus curation-review provenance; can be rebuilt or dropped without touching the dictionary |
| Release cadence | when sources change | when the curriculum changes |
| Reference to the other | — | by `lexeme_ref` (existing lexeme id), resolved through `content_redirect` exactly as `saved_word.content_ref` is today |

Why a separate file instead of more tables in `content.sqlite` (recommended, alternative below):
- License isolation: the dictionary stays CC BY-SA/attribution data; curated lists and any user-supplied level data can be added, removed or withheld from a distribution without rebuilding or re-validating 266 MiB.
- The runtime already keeps content and user databases separate and never attaches them; a second read-only content file follows the same rule (query each, join in code).
- Small (target < 20 MiB), so it ships and updates cheaply.

Alternative considered: add the learning tables to `content.sqlite` as schema 3. Simpler for joins and one install path, but couples a 266 MiB rebuild to every curriculum edit and mixes license scopes in one artifact. Not recommended.

Alternative considered: user-side only (no learning pack; derive everything at runtime from the dictionary). Cannot carry review state, topics, or examples; rejected.

## 2. Verified, mapped, reviewed, inferred, generated, missing

Every piece of educational metadata carries one of these evidence classes. The UI may show only the first three as fact.

| Class | Meaning | Example | Shown as fact? |
|---|---|---|---|
| `source` | stated by a source for exactly this item | CEFR-J says `apple` is A1 | yes |
| `mapped` | deterministic rule from a source label to our taxonomy; the rule id is stored | CEFR-J tag "Food and drink" → topic `food-drink` | yes, with provenance |
| `reviewed` | a person checked it against the source and signed off (reviewer + date stored) | a lesson's chosen sense | yes |
| `inferred` | a heuristic without review (for example "sentence probably uses this sense") | automatic example matching | **no** until reviewed |
| `generated` | produced by a model | — | **never shipped** in this project (no AI) |
| `missing` | no data | English meaning before enrichment | shown as an honest empty state |

This reuses the existing `quality` vocabulary where it exists (`source`, `verified`≈`reviewed`, `unverified`≈`inferred`, `synthetic`) so existing rows and constraints stay valid; new columns use the table above.

## 3. Proposed schema changes

### 3.1 Dictionary pack (`content.sqlite`) — **no schema change**
Enrichment is new rows in existing tables; the pack stays at `schema_version` 2 and old apps keep working:
- English definitions, Vietnamese glosses → `sense` + `gloss` (existing `language`, `quality` columns).
- IPA, zhuyin → `pronunciation` with new `type` values `ipa`, `zhuyin` (free text column; the app ignores unknown types today — to be confirmed by a test before release).
- TBCL/TOCFL level (if a permitted source exists) → `level_assignment` with new `scale` values.
- Sentences and translations → existing `sentence`, `sentence_translation`, `sentence_lexeme`.
- Source/license → `source_release`, `source_record` as today.
- One additive item for the device profile: keep `raw_metadata_json` topic tags out of the device pack (they move to the learning pack instead, see below). No change.

### 3.2 Learning pack (`learning.sqlite`, new, schema 1)

```
lp_meta(key PRIMARY KEY, value)                      -- schema_version, pack_id, pack_version, dictionary_pack_id, dictionary_pack_version_min
source_release(...), source_record(...)              -- same shape as the dictionary pack (provenance)
topic(id PK, slug UNIQUE, language_code, title_en, title_zh, title_vi NULL, parent_id NULL, order_no, rule_id NULL)
topic_member(topic_id, lexeme_ref, evidence CHECK(evidence IN ('source','mapped','reviewed','inferred')),
             rule_id NULL, source_record_id NULL, reviewed_by NULL, reviewed_on NULL, PRIMARY KEY(topic_id, lexeme_ref))
lesson(id PK, language_code, slug UNIQUE, title_en, title_zh, level_scale NULL, level_label NULL, topic_id NULL, order_no)
lesson_item(lesson_id, ord, lexeme_ref, sense_ref NULL, teach_gloss_text NULL, teach_gloss_lang NULL,
            teach_gloss_evidence NULL, example_sentence_ref NULL, PRIMARY KEY(lesson_id, ord))
text_item(id PK, language_code, title, body, source_record_id, license, level_label NULL, evidence)       -- reserved for reading (empty in 6.2)
exercise(id PK, kind, ...)                                                                                  -- reserved; not created in 6.2
```
Notes:
- `lexeme_ref` and `sense_ref` are the existing stable ids (`en|lemma|pos`-based, `zh|trad|simp|pinyin`-based). A learning pack declares the minimum dictionary pack version it was built against; at runtime unresolved refs follow `content_redirect` (existing algorithm in `contentDb.resolveRef`) and, if unresolved, the item is skipped, never shown broken.
- `teach_gloss_*` lets a lesson use a **reviewed** definition without editing dictionary rows, which also keeps MOE (no-derivatives) text unaltered: MOE text is referenced, never rewritten.
- `text_item`, `exercise` exist only to reserve the shape for Phases 8–10; they are created empty or not at all in 6.2 (decision below).

### 3.3 User database (`user.sqlite`) — **no change in 6.2**
Lesson progress (`lesson_progress`, a migration 006) is designed in Phase 7 (Guided Learning) when a lesson UI exists. Saved words, cards, review log and settings are untouched. A word learned from a lesson becomes a normal `saved_word` + FSRS card through the existing path, so scheduling and history are unchanged.

## 4. Migration and backward compatibility

1. Existing installs: the bundled pack and the user database do not change in 6.2; no migration runs.
2. When a learning pack is later shipped, the app installs it as a second pack through the same verified-install path (`installPack` generalised by `packKind`), and treats absence as "no guided content", falling back to today's behavior.
3. Dictionary pack upgrades (new definitions) are a new `packVersion` of the same `packId`; the current rule (`shouldInstallBundled`) already installs newer versions and keeps user data. Identifiers never depend on release, level or gloss (tested today), so enrichment cannot change an id.
4. Saved words keep resolving through `content_redirect`; if enrichment ever splits or merges a lexeme, a redirect row is written (existing mechanism) and cards keep their snapshot text.
5. Device-profile derivation (`derive-device`) must learn the new `type`/`scale` values and keep size within budget; size growth is measured and reported before shipping.
6. Rollback: removing the learning pack restores today's app; removing an enriched dictionary version restores the previous pack.
7. Compatibility test (Phase 6.2 gate): the current APK's search, word detail and reader work against the enriched dictionary pack without code change.

## 5. Data enrichment pipeline design

Stages, each a deterministic command with a report; raw files immutable; every run records input hashes; quarantine instead of silent merge.

| # | Stage | Input → output | Rules and checks |
|---|---|---|---|
| 0 | **Approval gate** | `docs/SOURCES.json` entry + download manifest (URL, expected size, license page, license quote, date) | No fetch without your approval of that manifest; size shown first; license read from an authoritative page, saved in `docs/evidence/` |
| 1 | **Acquire** | approved URL → `raw/<slug>/<version>/` + SHA-256 + `RETRIEVED_AT` | write-once, read-only; ≤ approved size |
| 2 | **Parse (adapter per source)** | raw → `staging/<slug>/<version>/parsed.jsonl` + `quarantine.jsonl` + `report.json` | reuse the existing adapter pattern; new adapters: `oewn`, `kaikki-vi` (and later `tatoeba`, user-supplied `tbcl`) |
| 3 | **Normalize** | NFC, trim, POS mapping, lookup keys | same functions as today (`map_pos`, `lookup_key`) so keys agree |
| 4 | **Deduplicate / match** | staging rows → candidate matches to existing lexemes | English match key: `clean(lemma)` + mapped POS; zh: trad+pinyin(+simp). **One-to-one matches are accepted; one-to-many or zero are quarantined with the reason**, never guessed. Case-sensitive identity is preserved (see DECISIONS: `March`/`march`) |
| 5 | **Identifier mapping** | matches → existing lexeme ids | new rows reuse ids; a source entry with no existing lexeme does **not** create one in the dictionary unless the adapter is the lexeme-owning source for that language |
| 6 | **Definition enrichment** | matched OEWN senses → `sense`/`gloss` (`quality='source'`) | beginner view uses at most N senses per word (configured), ordered by source order; no rewriting; Princeton + OEWN attribution kept |
| 7 | **Level mapping** | source labels → `level_assignment` | scale string names the source; no cross-scale conversion; TBCL/TOCFL only from a permitted source or a user-supplied local file (marked non-redistributable) |
| 8 | **Topic classification** | CEFR-J tags (and later others) → `topic_member` | a reviewed **mapping table** `taxonomy/topic_map.csv`: (source field, source label) → topic slug, rule id; label variants normalized in the table ("Work and Jobs"/"Work and jobs"); unmapped labels listed in the report; stray values ("darling", "重複？") quarantined |
| 9 | **Example association** | Tatoeba sentences ↔ lexemes | tokenize with the app's segmenter logic; keep only sentences that pass explicit filters (length, every word in the allowed level set); evidence `inferred` until reviewed; author attribution from the detailed export |
| 10 | **Curate** | candidate lists → reviewed lesson files `curriculum/<lang>/<topic>.csv` (tracked in git, small; CSV because the ETL is stdlib-only) | human review recorded (who/when); only `source`/`mapped`/`reviewed` items enter lessons |
| 11 | **Validate** | pack + learning pack | counts reconcile (input = imported + rejected + collapsed); every `lexeme_ref` resolves; no gloss without a source record; no `generated`; no row with evidence `inferred` flagged shippable; license present for every source; stable-id tests; user-data-preservation test |
| 12 | **Build SQLite + manifest** | → `processed/<pack>/<version>/` | existing `build`/`validate_pack`; learning pack has its own manifest and checksums; `redistributable` flag in the manifest (false for user-supplied sources) |
| 13 | **Package for the app** | pack(s) → app asset (existing `stagePack` plugin, generalised) | hash verified at staging; size budget reported |

Provenance: every enriched row points to a `source_record`; every `topic_member`/`lesson_item` carries its evidence class and either a rule id or a reviewer.

### Handling non-redistributable data (Taiwan lists)
Because TBCL, TOCFL and CCCC are published "all rights reserved", the pipeline supports a **user-supplied source** path (the registry already has the pattern, `personal-anki`): you place a file you are entitled to use in `raw/` yourself; the build produces a pack marked `redistributable=false`, kept out of git and out of any shared APK. This is a design option, not a legal conclusion; permission from NAER/TOCFL would change it.

## 6. Starter curriculum proposal

Principles: every word and every label must be traceable to a source row; a theme may be empty or thin and say so; no invented topics, translations, or examples.

### English (all counts are verified candidates from CEFR-J tags, awaiting review; nouns only)

| Theme | A1 | A2 | Source tag(s) | Realistic lesson size | Status |
|---|---|---|---|---|---|
| Greetings | 0 | 0 | none in any source read | 0 verified words | **Gap.** Needs a source of functional phrases (Tatoeba sentences, reviewed by you), not a word list |
| Family | 29 | 6 | Family life | ~30 after removing loose entries | Ready for review |
| Food and drinks | 56 | 41 | Food and drink | ~60–90 | Ready for review |
| Work | 27 | 32 | Work and Jobs | ~50 (A1–A2) | Ready for review |
| Education | 26 | 43 | Education | ~60 | Ready for review |
| Transportation | 14 | 3 | Ways of travelling | ~15–20 | Thin; consider adding Threshold "Travel" after review |
| Shopping | 95 | 91 | Shopping; Things in the town, shops and shopping | ~60 after review (broad tag) | Needs review |
| Daily routines | 9 | 3 | Threshold "Daily life" | ~12 | Thin; mostly nouns, no routine verbs |

Honest ceiling for English with data in hand: roughly 250–350 reviewed beginner nouns across six themes, **with no meanings** until definitions are enriched (OEWN) and a reviewed teaching gloss is chosen per item. Verbs and adjectives (essential for "daily routines") have no topic data at all.

### Traditional Chinese
Verified data in the repo today: 125,595 CC-CEDICT entries with pinyin and English glosses; **no level, no topic, no zhuyin**. A curriculum cannot be built from verified data yet. Paths, in order of readiness:
1. **MOE dictionary (CC BY-ND 3.0 TW, verbatim)** adds zhuyin and Taiwan definitions, but no level or topic.
2. **Permission or user-supplied TBCL/TOCFL** would add levels (and possibly situations via CCCC); until that is in hand, **Chinese starter lessons are BLOCKED**.
3. Interim, no new data: "learn words from a text you pasted" (existing reader + dictionary).

I will not hand-pick a "beginner Chinese list" from CC-CEDICT: that would be inventing level assignments.

## 7. Future-module readiness (data model only; nothing built)

| Module | Hook in the model |
|---|---|
| Guided vocabulary lessons | `lesson`, `lesson_item` |
| Reading / immersion | `text_item` (licensed or user texts), `sentence`, tap-to-lookup via existing lexeme keys |
| Sentence translation | `sentence_translation` with `quality` and `locale` |
| Tap-to-lookup | unchanged (dictionary pack) |
| Listening / transcripts | `audio` table exists; `text_item` + `sentence` supply transcripts; audio rows need per-recording license |
| Grammar exercises | `grammar_point` exists; `exercise` reserved |
| FSRS | unchanged; lessons feed the existing save→card path |
| TOEIC / TOCFL prep | `level_assignment.scale` carries any scale name; **no TOEIC data exists and none is implied by CEFR** |

## 8. Phase 6.2 implementation plan (after approval; slices in order)

Each slice is small, test-first, and ends with a report in `docs/STATUS.md`. Risk-based review: full review for the matcher and pack builder only.

| Slice | Deliverable | Needs your approval? |
|---|---|---|
| **A. Topic recovery** | Adapter reads the topic columns already in `raw/` (no download), `taxonomy/topic_map.csv`, normalization report (label variants, unmapped, stray values), `topic` + `topic_member` in a **fixture** learning pack, validated | No |
| **B. Learning-pack schema + builder + validator** | `data/schema/learning.sql`, `etl` builder and `validate_learning_pack`, manifest, fixture tests, reference/redirect tests, user-data-preservation test | No (new schema file only; no production schema change) |
| **C. Curriculum review files** | `curriculum/en/*.csv` for Family, Food and drinks, Work, Education, Transportation, Shopping, Daily routines generated as candidate lists from slice A for **your review**; reviewed items marked with reviewer and date | Your review time |
| **D. English definitions** | Download manifest for Open English WordNet (size to be read first), `oewn` adapter, matcher with quarantine, match-rate report over the 9,757 headwords, 100-word human sample | **Yes: download** |
| **E. Vietnamese coverage probe** | Download manifest for `vi-extract` (33 MB gz), measure how many of the 9,757 English words and 125,595 Chinese entries it covers and what quality; report only, no merge | **Yes: download** |
| **F. MOE reference layer** | Manifest for the 簡編本 text database; verbatim storage with attribution; zhuyin matching report to CC-CEDICT entries | **Yes: download; and confirmation that format conversion is acceptable** |
| **G. Examples probe** | Tatoeba (detailed export + links) filtered to English/Mandarin/Vietnamese, size read first; association filter and report; no shipped examples until reviewed | **Yes: download** |
| **H. Rebuild and gates** | Enriched dictionary pack (schema 2, new rows), learning pack, size and compatibility report, current-APK compatibility test | No |
| **I. Chinese levels decision** | Either user-supplied TBCL/TOCFL import path, or a permission request; no data shipped until decided | **Yes: your decision** |

Slices A, B, C and H can proceed without any download. D–G are independent of each other once approved.

## 8a. Review of slices A, B and C

All three need **no download, no production schema change and no app change**. They touch only new files in `etl/`, `data/schema/`, `taxonomy/`, `curriculum/`, `tests/` and docs, plus one subcommand added to `etl/cli.py`. Workflow per `docs/SKILL_ROUTING.md`: Superpowers (plan, TDD, verification), `language-data-etl` for A and C, `language-sqlite-packs` for B (single schema owner), `language-domain-acceptance` evidence in the same report. No UI or Expo skills (no UI work). One slice at a time, one writer, because A and B both add a subcommand to `etl/cli.py`.

### Slice A — Topic recovery from raw CEFR-J

| | |
|---|---|
| **Objective** | Turn the thematic tags already in `raw/cefr-j/1.5/*.csv` into reviewed-ready topic candidates with explicit rules, without inventing any mapping. |
| **Scope** | (1) Read the three tag columns through the existing CEFR-J parser (`etl/cefrj.py`, the same slash-variant and POS handling, so each row resolves to the same lexeme id as in the pack). (2) A tracked mapping table `taxonomy/topic_map.csv`: (source field, normalized source label) → topic slug, rule id, with the label variants and typos normalized in the table (Work and Jobs / Work and jobs, Arts / Art, travelling / traveling). (3) Report: counts per field, label, level and POS; unmapped labels; stray values ("darling", "重複？") quarantined with reasons; headwords whose id does not resolve. (4) Candidate lists per proposed theme (Family, Food and drinks, Work, Education, Transportation, Shopping, Daily routines) as CSV for slice C. No pack is written. |
| **Files affected** | New: `etl/topics.py`, `taxonomy/topic_map.csv`, `tests/test_topics.py`, `tests/fixtures/` (small labeled CEFR-J topic fixture with variants and stray values). Modified: `etl/cli.py` (new `topics` subcommand). Generated, git-ignored: `staging/cefr-j/1.5/topics.report.json`. Tracked candidates: `curriculum/en/_candidates/*.csv`. Docs: `docs/STATUS.md`. |
| **Dependencies** | `raw/cefr-j/1.5` (present, read-only), existing `etl.cefrj`/`etl.identity`. None external. |
| **User-facing improvement** | None in the app. It produces the first reviewable vocabulary lists by theme, and is the prerequisite for topic browsing in Phase 7. |
| **Acceptance** | Every tagged row (2,157) is either mapped by a rule id or listed as unmapped/quarantined; counts reconcile (tagged = mapped + unmapped + quarantined); the two stray values are quarantined, not mapped; every candidate resolves to an existing lexeme id of the device pack (resolution rate reported, failures listed, none guessed); rerun gives identical output; `raw/` hashes unchanged. |
| **Test strategy** | Python `unittest`: variant-label normalization, stray-value quarantine, multi-tag rows (a word with CI1 and Threshold tags gets both), slash headwords (`neighbor/neighbour`), POS-qualified identity (same lemma, different POS), id resolution against the fixture pack and, when present, the real device pack (NOT RUN if absent), idempotence, raw immutability. |
| **Licensing** | CEFR-J: free with citation, modification allowed if cited. Tags are the CEFR-J project's own columns; our contribution is the label→slug mapping. Every candidate keeps the source tag and carries the CEFR-J citation; the result is "mapped" evidence, never described as an official taxonomy. The tag frameworks behind CEFR-J (Core Inventory, Threshold) are not separately licensed by us: only the short category names are reused. |
| **Risks and blockers** | Tags cover nouns only (4 verbs, 3 adjectives), no C1/C2, no Greetings; two frameworks mixed; loose entries (`home` under Family). No blocker. Mitigated by slice C review. |

### Slice B — Learning-pack schema, builder and validator (fixtures only)

| | |
|---|---|
| **Objective** | Make the learning dataset a real, validated artifact separate from the dictionary, before any content is in it. |
| **Scope** | `data/schema/learning.sql` (tables in section 3.2 of this plan, evidence CHECK constraints, no `exercise`/`text_item` rows); `etl` builder producing a **fixture** learning pack with its own manifest (`packKind: learning`, `fixture: true`, `redistributable`, minimum dictionary pack version, checksums); a dedicated `validate_learning_pack` (own rules: schema, evidence values, `inferred`/`generated` rejected in a shippable pack, every `lexeme_ref` resolves against a given dictionary pack or follows `content_redirect`, attribution present for every source, hashes, sizes, path containment). The existing `validate_pack`/activation is deliberately **not** reused: it refuses unknown tables and meta keys by design, so a learning pack never passes through it and cannot weaken it. |
| **Files affected** | New: `data/schema/learning.sql`, `etl/learning.py`, `tests/test_learning_pack.py`, fixture inputs. Modified: `etl/cli.py` (`build-learning`, `validate-learning`), `docs/DATA_CONTRACT.md` (already extended), `docs/STATUS.md`. Not touched: `data/schema/content.sql`, `data/schema/user.sql`, `etl/pack.py`, `etl/device.py`, anything under `app/`. |
| **Dependencies** | Slice A's candidate format (for realistic fixtures); the existing fixture dictionary pack for reference tests; `language-sqlite-packs` rules. |
| **User-facing improvement** | None in the app. It guarantees that a later learning pack cannot corrupt or silently diverge from the dictionary. |
| **Acceptance** | A fixture learning pack builds, validates and is flagged fixture; forged packs (bad hash, path traversal, unknown evidence, `generated` rows, dangling `lexeme_ref`, missing attribution) are rejected; unresolved refs reported and, in the runtime reference algorithm, skipped rather than shown broken; redirected refs resolve; rerun logical equality; the existing Python suite and the app's `npm test` still pass unchanged; `user.sqlite` bytes unchanged by building or validating. |
| **Test strategy** | `unittest` with adversarial manifests mirroring the existing pack tests; redirect and missing-ref cases using the existing `resolve` logic; a real-data gate (refs against `processed/phase0-real-device`) that reports NOT RUN when absent; full suite run, results in STATUS. Mutation-style check on the validator (break one rule, expect a failing test) because this validator guards license-bearing content. Full review for this slice (pack format is high risk). |
| **Licensing** | Schema only; fixtures are synthetic and labeled. The `redistributable` flag and per-source license/attribution fields are the mechanism that later keeps restricted or user-supplied material out of shared builds. |
| **Risks and blockers** | A second pack kind means Phase 7 must generalise the app's installer (`installPack`) by pack kind: not done here, so no runtime effect yet. Schema choice is a proposal (separate file versus schema 3) and needs your approval (decision 1). |

### Slice C — Reviewed English starter lists

| | |
|---|---|
| **Objective** | Get human-reviewed, source-traceable beginner word lists per theme, labeled honestly, ready to become lesson content. |
| **Scope** | From slice A's candidates, produce `curriculum/en/<theme>.csv` with columns: lexeme key, headword, POS, CEFR-J level (source), source tags, proposed theme, decision (keep / drop / unsure), reviewer, reviewed date, note. A summary command prints per-theme verified/reviewed counts and gaps. Selection criteria are written down (for example: A1–A2 only for "starter", single-sense nouns first, drop loose tags) and recorded in the file header, so the curated set is your documented choice, not a copy of any official list. The label is "Starter (curated)" with `evidence = reviewed`. |
| **Files affected** | New: `curriculum/en/*.csv`, `curriculum/README.md` (criteria; or a section in `docs/DATA_CONTRACT.md` to avoid a new document), a small `etl/curriculum.py` summary/validation helper, `tests/test_curriculum.py`. Docs: `docs/STATUS.md`. |
| **Dependencies** | Slice A (candidates). **Your review time** is the real dependency: I generate candidates; I do not mark items reviewed on your behalf. Optional: slice B for loading reviewed lists into a fixture learning pack. |
| **User-facing improvement** | None in the app yet. You get concrete lists to read and correct. Phase 7 can then offer "learn words by theme" from reviewed content. |
| **Acceptance** | Each theme file validates (known columns, keys resolve to existing lexemes, no duplicate keys, decision values valid); only rows with a reviewer and date count as reviewed; the summary reports reviewed counts per theme and lists the empty/thin themes (Greetings 0, Daily routines and Transportation thin); no row lacks a source tag; no meaning, translation or example appears in the files unless it came from an approved source. |
| **Test strategy** | `unittest` for the validator (bad decision value, missing reviewer on a "keep", unresolved key, duplicate); a golden-sample check that the A1/A2 counts in candidates equal slice A's report; human review itself is the main check, with the reviewer's corrections recorded as a diff of the candidate file. |
| **Licensing** | Contents are CEFR-J headwords with their tags (cite CEFR-J). The curated selection is your original work built from permitted sources. It is labeled "Starter (curated)", never as TOCFL/TBCL/TOEIC, and is not derived from restricted lists. A Chinese equivalent is **not** part of this slice: Chinese curation needs a permitted basis (see decision 3). |
| **Risks and blockers** | Candidate quality (loose tags) is only as good as the review; thin themes will stay thin; English items still have no meaning until definitions are enriched; review effort is human time. |

### How A, B and C prepare Phase 7 (Guided Learning) and Phase 8 (Reading and Immersion)

- **Phase 7 (Guided Learning):** A gives topic membership with provenance; C turns it into reviewed lesson candidates; B gives the container (lessons, items, evidence classes, redirect-safe references, validation). With them, Phase 7 can build "browse by theme and level" and "learn 10 new words" from a learning pack, push saved words into the existing deck and FSRS path unchanged, and show honest empty states for Greetings and for Chinese. Without them Phase 7 would be browse-by-level only, with arbitrary word order.
- **Phase 8 (Reading and Immersion):** B reserves `text_item` and the sentence links in the same pack family, with `redistributable` and per-source licenses, so licensed or user-supplied texts and Tatoeba sentences can be added later without another structural change. Reviewed word lists (C) give level-aware vocabulary sets that a later "graded reading" filter can check sentences against (for example, show only sentences whose words are in the learner's levels). Tap-to-lookup keeps working against the unchanged dictionary pack. None of this is built in A–C.

### What A–C deliberately do not do
No download, no definitions or translations, no Chinese content, no pack bundled in the APK, no change to search, FSRS, saved words or `user.sqlite`, no new app dependency.

### Recommended order
1. **A** (smallest, unlocks the rest; read-only on `raw/`).
2. **B** (schema owner decision needed first: approve the separate learning pack), built while you review.
3. **C** (starts as soon as A produces candidates; your review runs in parallel with B).
4. Gate: Phase 6.2 report in `docs/STATUS.md`, then decide download slices D–G one at a time and the Chinese route (I).

## 9. Acceptance criteria (Phase 6.2)

1. **AC-1** Existing stable ids unchanged: for every lexeme in the current device pack, the id in the enriched pack is identical (test over all 135,352).
2. **AC-2** `user.sqlite` is byte-identical after installing an enriched dictionary pack and a learning pack (existing preservation test extended).
3. **AC-3** The current released app (S6 APK) opens, searches and shows words against the enriched dictionary pack with no code change.
4. **AC-4** Every definition, gloss, IPA, example, level and topic row has a `source_record` with a license and attribution; zero rows with evidence `generated`; zero `inferred` rows in the shippable learning pack.
5. **AC-5** Match report for each enrichment source: input, matched one-to-one, quarantined (with reasons), unmatched; counts reconcile exactly; a 100-item human-reviewed sample reports error rate.
6. **AC-6** Topic table: every shipped label maps by a rule id or a reviewer; unmapped and stray labels listed, none silently dropped or guessed.
7. **AC-7** Starter curriculum: each theme reports verified count, reviewed count and gaps; the empty or thin themes (Greetings, Daily routines, Transportation, all Chinese) are reported as such.
8. **AC-8** Learning pack validates: all `lexeme_ref`s resolve or follow redirects; unresolved refs reported; schema, indexes and manifest verified; hash and size recorded.
9. **AC-9** License report generated from pack data (not hand-typed) lists each source, license, attribution text and redistributable flag; MOE text is stored verbatim (hash comparison against the source file).
10. **AC-10** Size report: dictionary pack growth, learning pack size, APK and installed-size projection; budget agreed before any enriched pack is bundled.
11. **AC-11** No download beyond the approved manifests; raw files unchanged (hash check); no network use by the app.

## 10. Test strategy

- **Python (existing unittest suite, stdlib):** adapter parsing against labeled fixtures; matcher one-to-one/ambiguous/none cases including the `March`/`march` and homograph cases; id-stability tests extended to new rows; topic-map tests (variant labels, unmapped, stray values); learning-pack builder and validator (forged/dangling refs rejected); pack idempotence (rerun logical equality); raw immutability; user-data preservation across pack replacement; real-data gates that skip with NOT RUN when files are absent.
- **App (node:test, `node:sqlite`):** the app's pack reader opens the enriched dictionary pack and returns the same lookup results as before for the golden sample, plus new pronunciation types do not break detail rendering; resolve of learning refs.
- **Human review:** 100-item samples per enrichment source, reviewer and result recorded in `docs/evidence/`.
- **Device:** only the compatibility check (AC-3) on the emulator; guided-learning UI is not built in this phase.
- **Reporting:** PASS / FAIL / NOT RUN with commands in `docs/STATUS.md`; physical-device remains NOT RUN.

## 11. Risks and blockers

| # | Risk / blocker | Effect | Mitigation |
|---|---|---|---|
| R1 | **Taiwan level lists (TBCL, TOCFL, CCCC) are "all rights reserved"** | No openly shippable Chinese levels or topics; Chinese guided curriculum is blocked | Ask NAER/TOCFL for permission; or user-supplied local import (non-redistributable pack); or defer Chinese lessons. Do not ship ivankra CSVs (no license) |
| R2 | The registry note that TBCL is "CC BY" is not supported by anything read | Wrong assumption in `docs/SOURCES.json` | Correct the note when approved |
| R3 | English topics cover ~28% of CEFR-J rows, nouns only, no C-levels, no Greetings | Thin themes; no routine verbs | Say so in the UI; add sources only after license reading; Greetings need reviewed phrase content |
| R4 | CEFR-J tags mix two frameworks and contain label variants and stray values | Wrong topics if mapped carelessly | Reviewed mapping table, quarantine, human review of every shipped member |
| R5 | OEWN definitions are terse and fine-grained | Poor beginner meanings | Sample review; N-sense cap; reviewed teaching gloss per lesson item; no rewriting |
| R6 | Kaikki license not stated on its pages; extracts are huge (English 2.9–3.2 GB) | Legal ambiguity and storage cost | Prefer OEWN for definitions; use Kaikki only for small, measured pulls after approval and license check |
| R7 | Vietnamese coverage is unknown | May be sparse for beginner words | Probe first (slice E); never machine-translate |
| R8 | Tatoeba license is per sentence, not in the export; Mandarin script and Taiwan usage unlabeled | Attribution and Traditional/Simplified mixing errors | Use the detailed export (author), filter by script detection, mark `inferred` until reviewed |
| R9 | MOE text is no-derivatives | Cannot merge or edit MOE definitions | Store verbatim in a reference layer, link by key; confirm the format-conversion reading |
| R10 | CC BY-SA share-alike and per-author attribution for a public APK | Release blocker if distributed publicly | Generate credits from pack data; decide on public distribution before Phase 14 |
| R11 | Pack growth (definitions, examples) on top of a 266 MiB pack | APK/installed size worsens | Learning pack separate; size report before bundling; consider uncompressed asset or integer keys later |
| R12 | Review effort is human time | Curriculum quality depends on it | Small lists; generate candidates, you approve |

## 12. Decisions I need from you

1. **Architecture:** approve the separate `learning.sqlite` learning pack (recommended) or choose schema 3 inside `content.sqlite`.
2. **Downloads (each separately):** Open English WordNet (size first), Vietnamese Wiktionary extract (33 MB gz), MOE concised dictionary data, Tatoeba detailed export + links. Which to approve, in what order.
3. **Chinese levels:** pursue permission from NAER/TOCFL, use a user-supplied local import (non-redistributable), or defer Chinese lessons.
4. **Greetings:** accept that it needs reviewed phrase content (not a word list) and will come later.
5. **Public distribution:** will the app ever be distributed beyond your own devices? It decides how strict the license handling must be.
6. **Correct `docs/SOURCES.json`:** may I amend the TBCL/TOCFL notes to match what was read?
