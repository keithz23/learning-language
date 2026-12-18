# Phase 0 — Data Foundation: design

Status: **DRAFT, awaiting approval.** No code has been written. Not a git repo, so nothing is committed.

## Intent
Prove that the offline content pipeline works end to end before any app code exists: real source files → staging → normalized records → a versioned, verifiable SQLite content pack, with `user.sqlite` surviving pack replacement. Everything later (Android import, lookup, FSRS) depends on stable IDs, provenance and a safe pack lifecycle, so those are what Phase 0 proves.

## Goals
1. Repeatable stdlib-Python ETL with one adapter per source: CEFR-J CSV (+ Octanove C1/C2 CSV) and CC-CEDICT TXT.
2. Validated, amended `content.sql` (candidate v0.1 → v0.2) and `user.sql` (unchanged unless a defect is found).
3. Two packs built by the same code: a **synthetic fixture pack** (labeled `fixture=true`) and a **real-input pack** from the downloaded files (`fixture=false`, not release content).
4. Manifest with SHA-256/size per artifact; pack validator and atomic activate/rollback reference implementation.
5. Evidence in `docs/STATUS.md` / `docs/DECISIONS.md`: real PASS/FAIL/NOT RUN, input/imported/rejected counts, limitations.

## Non-goals / anti-goals
- No Expo, UI, Android code, TBCL, Tatoeba, Kaikki, audio, FSRS, sync, AI, or further downloads.
- Anti-goals: inventing Vietnamese glosses, levels, Taiwan readings or CEFR↔TBCL mappings; passing a fixture test and calling it a real-data pass; mutating `raw/`; fuzzy-merging entries.

## Inputs actually obtained (approved 2026-12-18; sha256 in `raw/SHA256SUMS.txt`, made read-only)
| Source | File | Rows | Terms |
|---|---|---|---|
| CEFR-J vocab 1.5 | `raw/cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv` | 7,799 | Free incl. commercial with citation; © Tono Lab, TUFS (repo README) |
| Octanove C1/C2 1.0 | `raw/cefr-j-octanove-c1c2/1.0/…csv` | 2,136 | CC BY-SA 4.0 |
| CC-CEDICT | `raw/cc-cedict/2026-12-17/cedict_1_0_ts_utf-8_mdbg.txt` (+ .gz) | 125,595 entries | CC BY-SA 4.0 (file header) |

Inspected facts that shape the design:
- CEFR-J columns: `headword,pos,CEFR,CoreInventory 1,CoreInventory 2,Threshold` (levels A1–B2 only). Octanove: `headword,pos,CEFR,notes` (C1/C2). No Vietnamese or definitions anywhere.
- 167 + 46 headwords hold slash variants (`analyze/analyse`, `a.m./A.M./am/AM`); 144 + 11 contain spaces; 847 CEFR-J headwords appear under several POS (distinct (headword,pos) pairs: no duplicates in CEFR-J).
- Octanove has 58 duplicate (headword,pos) pairs, 1 empty POS, 1 POS `vern` (apparent typo; kept as unknown, original preserved).
- CEDICT: 125,595 entries, all parse as `trad simp [pinyin] /g1/g2/`; 2,337 traditional headwords occur in several entries (different readings); 10 lines are not NFC; 1,228 use `u:` for ü; 47,453 have identical trad/simp; glosses embed `CL:`, `see`, `variant of`, `surname`, `Taiwan pr. […]` text.

## Approaches considered
- **A. Python stdlib only (chosen)** — `csv`, `gzip`, `sqlite3`, `unicodedata`, `hashlib`, `uuid`, `unittest`. No installs. TBCL/XLSX later will need a dependency decision then.
- B. pandas/openpyxl/pytest — faster for spreadsheets, but unnecessary installs for CSV/TXT.
- C. TypeScript — gains nothing for Mac-side pack building; Android validation stays TS in Phase 1.

## Design

### Layout (new, all in repo root)
```
etl/            adapters (cefrj.py, cedict.py), normalize.py, identity.py, pack.py (build/validate/activate), cli.py
tests/          unittest suites; tests/fixtures/ synthetic inputs (labeled)
raw/            immutable inputs (exists)
staging/<source>/<release>/   parsed.jsonl, quarantine.jsonl, report.json
processed/<pack-id>/<version>/  manifest.json, content.sqlite
.gitignore      raw/ staging/ processed/ (repo is not git yet; added for when it is)
```
Run: `python3 -m etl.cli build --pack fixture|real` and `python3 -m unittest discover -s tests`.

### Normalization and identity (my calls, to be recorded in DECISIONS.md)
- Text stored NFC; original line/row retained in `source_record.original_text`. No NFKC; case and tone/ü preserved. `lookup_key` = casefold + trim (English), NFC-trimmed for Chinese.
- **English lexeme** = (primary headword with case preserved, normalized POS) (amended 2026-12-18 with user approval after the final review: casefolding merged CEFR-J `March` A1 with `march` B1; casefold now applies only to `lookup_key`). Slash-separated headwords: first variant is the lemma, the rest are `form` rows (`kind=variant`). POS mapped from a fixed table; unmapped (`vern`, empty) → `unknown`, original in `raw_metadata_json`. Level rows: scale `CEFR-J` (levels from CEFR-J) and `CEFR-J-Octanove` for C1/C2 so provenance and licence stay distinct; extra CEFR-J columns kept in raw metadata.
- **Mandarin lexeme** = (traditional headword, Simplified form, numbered pinyin **case preserved**) from one CEDICT line (amended 2026-12-18 with user approval: lowercasing merged 1,186 pairs of distinct entries, e.g. 三 `San1` "surname San" vs `san1` "three"; a second amendment adds the Simplified form because 33 trad+pinyin keys, e.g. 執著 执着/执著, still collided; identity key is now exactly the CEDICT entry key) → homographs with different readings are separate lexemes. Locale `zh`, script `Hant` for the lemma, Simplified as a `Hans` form (only when different). Pinyin stored as `pinyin-numbered` (original) plus a derived `pinyin-marked`; derived values labeled. `Taiwan pr.` text stays inside the gloss; it is **not** promoted to a verified zh-Hant-TW reading.
- **Senses**: one `sense` per `/`-segment of a CEDICT line (ordinal as `source_sense_key`), gloss `quality=source`, language `en`. English-source senses have no definition (CEFR-J has none). This is an assumption: CEDICT segments are usually but not always distinct senses.
- **IDs**: UUIDv5 over a fixed project namespace and the identity key (never gloss, level or release). Source key: `(slug, natural key)`; exact-duplicate source rows collapse with a recorded count; **conflicting duplicates (e.g. same headword+POS, different CEFR) are quarantined, not merged**.
- **No cross-source links** in Phase 0 (English CEFR-J and Chinese CEDICT do not share lexemes). **No Vietnamese rows from real data**; the fixture pack contains clearly `synthetic` vi glosses only to exercise the path.

### Schema changes proposed (single owner: language-sqlite-packs)
- `schema_meta` gains `pack_id`, `pack_version`, `fixture` (so a fixture can't pass as content) and `schema_version=2`.
- Add UNIQUE constraints on `pronunciation(lexeme_id,type,value,source_record_id)` and `sentence_translation(sentence_id,locale,source_record_id)` for idempotent rebuilds.
- `lexeme.identity_key` doc: includes POS (English) / reading (Chinese). No other structural change; unused tables stay empty. `user.sql` untouched. Quarantine stays in staging (as the contract says), not in the pack.
- Each change is recorded with date, reason and trade-off.

### Pack lifecycle
- `build`: adapters → normalized → one deterministic insert order → `content.sqlite` → `PRAGMA integrity_check`/`foreign_key_check` → manifest (formatVersion, schemaVersion, packId, packVersion, locales, fixture, source releases, artifacts with relative path, SHA-256, size).
- `validate`: hash/size match, path containment (no absolute, `..`, symlinks), declared schema supported, integrity + FK checks, read-only open; treats the pack as untrusted (never executes SQL from it).
- `activate`: copy to a temp dir, validate, atomic switch of a `current` pointer, keep last known good; any failure leaves the previous pack active.
- Reference resolver (for tests; TS reimplementation is Phase 1): content_ref → active lexeme, via redirect, else "unavailable" with the saved snapshot intact.

## Test plan (TDD, stdlib unittest; every test written before its code)
Synthetic fixtures first, then the same tests parameterized over the real files.
1. Adapters: header detection, row/line counts, malformed rows quarantined with reason (bad column count, empty headword/POS, unparsable CEDICT line, bad encoding).
2. Normalization: NFC (decomposed accent), apostrophes, `u:`/ü, slash variants, Hans≠Hant, polyphone (same trad, different pinyin), duplicate headword+POS (identical vs conflicting).
3. Identity: rerun gives identical sorted logical rows and IDs; ID unaffected by release or gloss change.
4. DB: FK/uniqueness/non-empty/valid language-script CHECKs; every factual row has a source record; no vi/level/audio rows invented.
5. Pack: manifest hashes/sizes; tampered file, wrong schema version, path traversal, symlink, oversized file all rejected; failed activation rolls back to previous pack.
6. User data: `user.sqlite` (built from `user.sql`) holds saved word, card, review log; replace pack v1→v2 (including a removed lexeme and a redirected one); user DB bytes/rows unchanged, review IDs persist, missing ref → unavailable (snapshot kept), redirect → new lexeme.
7. Input immutability: raw SHA-256 before == after every build; build refuses to write under `raw/`.
8. Real-data gate (`language-domain-acceptance`, same report): counts input/imported/rejected/duplicate per source and level; CEDICT trad+simp present; unmapped POS reported. If `raw/` is absent the real tests are NOT RUN, never skipped as PASS.

## Acceptance criteria (Phase 0 done when all are evidenced)
All tests above PASS (command and output recorded); pack builds twice with logically equal output; real-input pack counts reconcile (input = imported + rejected + collapsed duplicates) per source; STATUS.md/DECISIONS.md updated; limitations stated (fixture ≠ real study content; no Vietnamese; no Android/device evidence; TBCL/Tatoeba not started). Stop there and ask before Phase 1.

## Skills used
Superpowers (this brainstorm → plan → TDD → verification, single pipeline); language-data-etl, language-sqlite-packs, language-domain-acceptance (`.claude/skills` copies only). Not used: UI/UX Pro Max, Expo, Anthropic document skills, subagents, worktrees.

## Left to the builder / open risks
- Exact POS mapping table and `lookup_key` rules (decided during TDD, recorded in DECISIONS.md).
- Size of the real CEDICT pack (est. tens of MB) — acceptable under `processed/`, untracked.
- Conflicting Octanove duplicates may be numerous; count reported, none merged.
- Whether to sort CEFR-J C1/C2 overlap with CEFR-J A1–B2 headwords (same headword in both files) — report, don't resolve.
