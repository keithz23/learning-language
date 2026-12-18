# Phase 0.1 — Light device profile (design, DRAFT for approval)

Owner: language-sqlite-packs (pack format/schema), with language-data-etl for the CLI step and language-domain-acceptance for the evidence. Workflow: Superpowers. Status: **awaiting user approval; nothing implemented.**

## Intent
The verified Phase 0 real pack is 355,295,232 bytes (339 MiB). Phase 1 must import it on an Android phone (copy + hash + open, about twice the space during import). The user asked to slim it first, keeping the canonical dataset, stable IDs and lookup quality. This adds a **device profile**: a smaller pack *derived from* the verified full pack, same tables and columns, so the Phase 1 runtime reads it with the same queries.

## Goals
- Same lexemes, forms, senses, glosses, pronunciations, levels, source records, with identical ids (stable IDs and user refs untouched; Traditional Chinese stays the lemma/primary form).
- Measured, documented size and lookup-latency before/after, on the real pack.
- Every omitted field and index documented (this file, docs/DECISIONS.md, manifest, `schema_meta`).
- A device pack can never pass as the full pack or a fixture.

## Non-goals / anti-goals
- No schema redesign, no integer keys, no `WITHOUT ROWID` (approach B, see below), no new data, no compression/zip, no Android work, no UI.
- Not a way to hide data loss: anything dropped is derivable audit text, listed below.
- No change to Phase 0 ETL output, the full pack, raw/, or user.sqlite.

## Measured baseline (real pack, Mac, read-only, warm cache, 15 runs)
Size by part (dbstat): build-time UNIQUE autoindexes ≈ 100 MiB (pronunciation 30.6, form 25.1, gloss 24.5, sense 10.0, source_record 10.0), primary-key autoindexes ≈ 50 MiB, `original_text` + `raw_metadata_json` payload 9.2 MiB.

| Query | Plan today | Median | Max |
|---|---|---|---|
| headword → lexeme (`lexeme_lookup`) | index search | 0.005 ms | 0.13 ms |
| script form lookup (`form_lookup`) | index search | 0.004 ms | 0.34 ms |
| forms / glosses / pronunciations / levels of a lexeme | served by the build-time UNIQUE autoindexes | ≈ 0.004 ms | < 0.5 ms |
| **senses of a lexeme** | **full table scan** (no index on `sense.lexeme_id`) | **9.8 ms** | 32 ms |
| **pinyin search** (`pronunciation.value`) | **full index scan** | **14.6 ms** | 395 ms |

Two findings shape the design: (1) the lexeme-detail lookups run on the very indexes I propose to drop, so they must be replaced by narrower ones, which cuts the saving; (2) two real lookups (senses, pinyin) are already unindexed, so the profile fixes them instead of preserving a gap.

## Approaches considered
- **A. Light device profile (chosen by the user).** Derive from the full pack: drop build-only UNIQUE autoindexes and audit text, add narrow lookup indexes, ANALYZE, compact. Same schema shape. Estimated **265–285 MiB** (≈ −20%).
- **B. Integer keys / `WITHOUT ROWID`.** Estimated ~150 MiB but a second schema (one-schema-owner rule), different runtime queries and its own verification. Kept as the follow-up if A proves insufficient on the emulator.
- **C. Keep the full pack.** Rejected by the user.

**Honest correction:** I earlier estimated ~230–250 MiB. That ignored the replacement indexes the lookups need. Recomputed: −100 MiB (dropped autoindexes) −9 MiB (audit text) +≈43 MiB (new narrow indexes) ≈ **−66 MiB**. This is an estimate; the build measures the real number.

## Design

### What the device pack keeps, drops and adds
| Item | Full pack | Device pack |
|---|---|---|
| Tables, columns, column types, CHECKs, FKs, primary keys | v0.2 | **identical** (`PRAGMA table_info` equal for every table) |
| All rows and all ids | all | **all, identical ids** (same row sets) |
| `source_record.original_text`, `source_record.raw_metadata_json` | populated | **NULL** (columns kept). Lost: the raw source line and the collapsed-duplicate detail (`merged_rows`). Audit copy remains in `staging/` and `raw/`. `source_record.source_key`, `locator`, `release_id` kept, so provenance and attribution (`source_release`) stay. |
| UNIQUE(lexeme_id,…) on `form`, `pronunciation`, `level_assignment`; UNIQUE(sense_id,…) on `gloss`; UNIQUE(source_record_id,source_sense_key) on `sense`; UNIQUE(release_id,source_key) on `source_record`; UNIQUE on `sentence_translation` | present | **removed** (build-time idempotency guards; the full pack still enforces them and the data is copied from it) |
| Kept constraints/indexes | | `PRIMARY KEY`s, `lexeme.identity_key UNIQUE`, `source_release` UNIQUE, `lexeme_lookup`, `form_lookup` |
| New indexes | | `form(lexeme_id)`, `sense(lexeme_id)`, `gloss(sense_id)`, `pronunciation(lexeme_id)`, `level_assignment(lexeme_id)`, `pronunciation(type,value)` (pinyin exact search), plus `sqlite_stat1` from `ANALYZE` |
| Row order on disk | by id | child rows grouped by parent (`lexeme_id`/`sense_id`, then id) for locality |

The device DDL is **generated from `data/schema/content.sql`** by an explicit allow-list of removed UNIQUE clauses plus an explicit list of added indexes (no second hand-written schema), and a test pins `table_info` equality and the exact index set.

### Mechanism
`etl/device.py`: `derive_device_pack(full_pack_dir, store_root) -> Path` (open full DB read-only via `connect_readonly`; `validate_pack` it first; create device DB; copy tables with `INSERT … SELECT`; NULL the two audit columns; create indexes; `ANALYZE`; `PRAGMA integrity_check`/`foreign_key_check`; write manifest). CLI: `python3 -m etl.cli derive-device --source <pack dir> [--store processed]`. Stdlib only; refuses to write under `raw/`; refuses an existing target.

### Identity and labelling
- `packId` = `<full packId>-device` (e.g. `phase0-real-device`), same `packVersion`, so full and device packs can coexist and are never confused. Manifest gains `profile: "device"` and `derivedFrom: {packId, packVersion, sha256}`; `schema_meta` gains `profile=device`, `derived_from_*`. `fixture` flag is inherited (a fixture-derived device pack stays `fixture=true`). `validate_pack` cross-checks manifest vs `schema_meta` for the new keys and checks the exact index set for `profile=device`. `schemaVersion` stays 2.
- Lexeme ids, `identity_key`, content_redirect rows and `source_release` rows are copied unchanged; `user.sqlite` stores only lexeme ids and snapshots, so saved words, cards and review history survive replacing the full pack with the device pack and any later pack (existing Phase 0 rules unchanged).

## Evidence plan (same report, STATUS.md)
Baseline first: build a benchmark `etl/bench.py` (stdlib) and run it on the **unchanged** full pack **before** any profile code. Then run it on the device pack.
- **Size:** file bytes, per table/index (dbstat), gzip size (informational, transfer only), build time.
- **Lookup performance (Mac, warm, fresh connection per sample, seeded sample ≈ 150 en + 150 zh headwords, 50 pinyin keys):** headword, script-form (Hant and Hans), pinyin exact, and the lexeme-detail bundle (forms + senses + glosses + pronunciations + levels): median and p95 per class, plus open time. Android timings: **NOT RUN** until an emulator/device exists (Phase 1).

## Acceptance gates (all must pass; PASS/FAIL/NOT RUN reported)
1. **Equivalence:** per table, row count and a content hash over every kept column equal between full and device (real pack); the two audit columns are non-NULL in full and NULL in device; id sets identical.
2. **Structure:** `table_info` equal for all tables; index set equals the documented list; `sqlite_stat1` present.
3. **Integrity:** `integrity_check` = ok, `foreign_key_check` empty, `validate_pack` passes (and rejects a device pack with a wrong profile/index set or tampered manifest).
4. **Lookup quality:** a golden query suite returns identical result sets on both packs (en and zh headwords, Hant and Hans forms, pinyin, detail bundle); `EXPLAIN QUERY PLAN` shows no table `SCAN` on `sense`, `gloss`, `form`, `pronunciation`, `level_assignment`, `lexeme` for the named queries.
5. **Performance:** for each class, device p95 ≤ max(1.25 × full p95, 1 ms); the two currently-scanning classes must improve. (Threshold is my proposal.)
6. **Traditional primary / data intent:** zh lexemes unchanged (125,595); no zh lexeme without a Hant form; lemma/locale untouched (covered by gate 1, asserted explicitly).
7. **User compatibility:** the existing user-data tests re-run with the device pack as the replacement pack (saved ref resolves, removed ref → unavailable with snapshot, redirected ref → new id); `user.sqlite` bytes unchanged.
8. **Safety:** derive never modifies the full pack or raw/; two derives are logically equal; an existing target is refused.
9. **Size:** reported. If the device pack is **not at least 15% smaller**, stop and report to the user instead of shipping it quietly.

## Tests (TDD, fixtures first)
Fixture full pack → derive → gates 1–4, 6–8 as unit tests (including: a deliberately dropped row, a changed id, an extra column, a missing index, a wrong profile, and a leftover `original_text` each fail the gate); real-data tests run only when `processed/` or `raw/` exist and print `NOT RUN` otherwise (gates 1–5, 9). Mutation checks as in Phase 0.

## Risks
- Saving smaller than hoped (~20%) → gate 9 and approach B follow-up.
- Dropping UNIQUE guards removes defence against a bad derive → mitigated by deriving only from a validated full pack plus gate 1 equivalence.
- `ANALYZE` stats are a snapshot; irrelevant for a read-only pack.
- Mac timings do not predict phone timings → Android measured in Phase 1.

## My calls (change any of them)
1. `-device` pack id suffix, same version. 2. NULL (not delete) the two audit columns. 3. Add `pronunciation(type,value)` for pinyin search (+≈6 MiB); not in the baseline contract, a Phase 1 dictionary decision could extend it (unaccented/toneless pinyin needs derived keys, not in scope). 4. Gate 5 threshold and gate 9's 15%. 5. Child rows clustered by parent.

## Out of scope / follow-ups
Integer keys (B), `WITHOUT ROWID`, FTS5, Chinese segmentation index, Android measurements, pack zipping for single-file import (Phase 1 design).
