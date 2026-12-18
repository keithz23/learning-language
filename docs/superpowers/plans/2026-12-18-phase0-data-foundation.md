# Phase 0 Data Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The repo is not a git repository, so there are no commit steps; each task ends with a full-suite run instead.

**Goal:** Build a stdlib-Python ETL that turns CEFR-J, Octanove C1/C2 and CC-CEDICT into a verified, versioned SQLite content pack with manifest, safe activation/rollback, and proof that `user.sqlite` survives pack replacement.

**Architecture:** One adapter per source parses raw files into `AdapterResult` (parsed records + quarantine + counts). A loader writes normalized rows into `content.sqlite` using deterministic UUIDv5 IDs. `pack.py` builds/validates/activates packs atomically. The same code builds a labeled synthetic fixture pack and a real-input pack.

**Tech Stack:** Python 3 (stdlib only: `csv`, `gzip`, `sqlite3`, `unicodedata`, `hashlib`, `uuid`, `json`, `unittest`). No installs.

**Spec:** `docs/superpowers/specs/2026-12-18-phase0-data-foundation-design.md` (approved 2026-12-18). Also read `docs/DATA_CONTRACT.md`, `data/schema/content.sql`, `data/schema/user.sql`.

## Global Constraints

- Python stdlib only; no new dependencies, no network access, no further downloads.
- `raw/` is immutable: never write under it; SHA-256 before == after every build.
- Text stored Unicode NFC (never NFKC); original line/row kept in `source_record.original_text`; tone marks, `ü`, capitalization preserved in display text.
- Never invent Vietnamese glosses, levels, Taiwan readings, audio, or CEFR↔TBCL mappings. Real-data packs contain zero `vi` glosses.
- Conflicting duplicates are quarantined, never merged. Unknown POS stays `unknown` with the original preserved.
- IDs: UUIDv5 of identity key only (never gloss, level, or release). Pack output must be logically equal on rerun (sorted rows); byte equality is not required.
- Fixture packs: `fixture=true` in `schema_meta` and manifest, source slugs prefixed `fixture-`. Real pack: `fixture=false`, labeled not-for-release in `pack_id` (`phase0-real`).
- `user.sqlite` is never modified by pack code.
- Test command: `python3 -m unittest discover -s tests -t . -v`. Real-data tests report NOT RUN (explicit skip message `NOT RUN: raw/ missing`) when `raw/` is absent.
- Phase 0 only: no Expo, UI, Android, TBCL, Tatoeba, Kaikki, FSRS.

## Review Focus

1. Input files with UTF-8 BOM, CRLF line endings, or trailing blank lines → parsed identically to clean input (tests in Task 3, 4).
2. Headwords with leading/trailing or non-breaking spaces → trimmed for keys, original kept (Task 2, 3).
3. Re-activating the same pack version, or building into an existing pack directory → no corruption, previous pack stays active (Task 7).
4. A build that fails midway → no half-written pack visible under `processed/` (Task 6).
5. CEDICT gloss text containing `[`, `]`, `:` or `Taiwan pr.` → parsed by the first `[...]` only and kept verbatim in the gloss (Task 4).

---

### Task 1: Scaffold and schema v0.2

**Files:**
- Create: `etl/__init__.py`, `etl/schema.py`, `tests/__init__.py`, `tests/test_schema.py`, `.gitignore` (lines: `raw/`, `staging/`, `processed/`, `__pycache__/`)
- Modify: `data/schema/content.sql` (v0.2 per spec), `docs/DECISIONS.md` (record each schema change: date, reason, trade-off)

**Interfaces:**
- Produces: `etl.schema.create_content_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool) -> sqlite3.Connection`, which applies `content.sql`, sets `PRAGMA foreign_keys=ON`, and writes `schema_meta` keys `schema_version='2'`, `pack_id`, `pack_version`, `fixture` (`'true'`/`'false'`).
- Produces: `etl.schema.create_user_db(path: Path) -> sqlite3.Connection` (applies unchanged `user.sql`).

- [ ] **Step 1: Failing tests** in `tests/test_schema.py`: `test_content_db_records_pack_identity_and_fixture_flag` (meta values read back), `test_schema_version_is_2`, `test_pronunciation_duplicate_rejected` (same `(lexeme_id,type,value,source_record_id)` twice → `sqlite3.IntegrityError`), `test_sentence_translation_duplicate_rejected`, `test_foreign_keys_enforced` (lexeme with unknown `source_record_id` → `IntegrityError`), `test_language_code_check` (`language_code='fr'` rejected), `test_user_db_created_independently`.
- [ ] **Step 2:** Run the suite; expect ImportError/FAIL.
- [ ] **Step 3:** Edit `content.sql`: `schema_version` value `'2'` (use `INSERT OR REPLACE`), add the two UNIQUE constraints from the spec. Implement `etl/schema.py` reading both SQL files relative to the repo root (not CWD).
- [ ] **Step 4:** Run the suite; expect PASS. Append the schema decisions to `docs/DECISIONS.md`.

### Task 2: Normalization and identity

**Files:** Create `etl/normalize.py`, `etl/identity.py`, `tests/test_normalize.py`, `tests/test_identity.py`.

**Interfaces:**
- Produces (`etl.normalize`): `nfc(s: str) -> str`; `clean(s: str) -> str` (NFC, replace NBSP with space, strip); `lookup_key(text: str, language: str) -> str` (`en`: `clean` then `casefold`; `zh`: `clean` only); `map_pos(raw: str) -> str` (fixed table: noun, verb, adjective, adverb, pronoun, preposition, determiner, conjunction, number, interjection, modal-auxiliary, be-verb, do-verb, have-verb, infinitive-to; anything else including empty → `unknown`); `pinyin_marked(numbered: str) -> str` (converts `u:`→`ü`, tone digits 1–4 onto the correct vowel per standard rule, 5/none = neutral; syllables starting with a non-letter token such as `11`, `D`, `C` pass through).
- Produces (`etl.identity`): `NAMESPACE: uuid.UUID = uuid.uuid5(uuid.NAMESPACE_URL, "urn:offline-language-hub:v1")`; `en_identity_key(lemma: str, pos: str) -> str` = `f"en|{lookup_key(lemma,'en')}|{pos}"`; `zh_identity_key(trad: str, pinyin_numbered: str) -> str` = `f"zh|{clean(trad)}|{pinyin_numbered.lower().strip()}"`; `stable_id(*parts: str) -> str` (UUIDv5 over `"|".join(parts)` under `NAMESPACE`).

- [ ] **Step 1: Failing tests:** `nfc("e\u0301") == "\u00e9"`; `clean("  word\u00a0")` trims NBSP; `lookup_key("Analyze","en") == "analyze"`; `lookup_key("ß","en") == "ss"`; apostrophe `’` preserved in display and NOT folded to `'` (decision: kept as-is, `lookup_key` also leaves it); `map_pos("modal auxiliary") == "modal-auxiliary"`, `map_pos("vern") == "unknown"`, `map_pos("") == "unknown"`; `pinyin_marked("lu:e4") == "lüè"`, `pinyin_marked("yao1 yao1 ling2") == "yāo yāo líng"`, `pinyin_marked("san1 D da3 yin4") == "sān D dǎ yìn"`; identity: same key → same id across calls, changing gloss/level is impossible by signature, different POS → different id, trad+different pinyin (行 `hang2` vs `xing2`) → different ids.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement. Tone-mark placement: `a`/`e` first, `ou`→`o`, otherwise the last vowel.
- [ ] **Step 4:** Run; expect PASS.

### Task 3: CEFR-J and Octanove adapters

**Files:** Create `etl/records.py`, `etl/cefrj.py`, `tests/fixtures/cefrj_sample.csv`, `tests/fixtures/octanove_sample.csv`, `tests/test_cefrj.py`.

**Interfaces:**
- Produces (`etl.records`): dataclasses `Parsed(source_key: str, locator: str, original_text: str, raw_metadata: dict, fields: dict)`, `Quarantined(locator: str, original_text: str, reason: str)`, `AdapterResult(records: list[Parsed], quarantine: list[Quarantined], counts: dict[str,int])` with `counts` keys `input, imported, rejected, duplicate_collapsed` and the invariant `input == imported + rejected + duplicate_collapsed`.
- Produces (`etl.cefrj`): `parse_cefrj(path: Path, *, scale: str, expect_header: list[str]) -> AdapterResult`. `fields`: `lemma` (first slash variant, `clean`ed), `variants` (remaining slash variants), `pos` (`map_pos`), `level`, `scale`. `source_key = f"{headword}|{pos_raw}"`, `locator = f"row {n}"` (data row number, 1-based). `raw_metadata` holds all other columns and the raw POS.
- Reads `utf-8-sig`, `newline=''`; header must equal `expect_header` exactly, else `ValueError` naming expected vs actual.

- [ ] **Step 1: Fixtures (hand-written, labeled synthetic in a leading `# ` comment is not allowed in CSV, so label via filename + docstring in the test):** CEFR-J sample ≈10 rows: slash variant `analyze/analyse`, `a.m./A.M./am/AM`, a headword under two POS, a headword with decomposed `é`, trailing-space headword, CRLF endings. Octanove sample: a `vern` POS row, an empty-POS row, an identical duplicate pair, a conflicting duplicate pair (same headword+POS, C1 vs C2), a normal row.
- [ ] **Step 2: Failing tests:** `test_slash_variants_split_lemma_first`; `test_unknown_pos_kept_unknown_original_preserved`; `test_empty_pos_quarantined_with_reason` (`"empty pos"`); `test_identical_duplicate_collapsed_and_counted`; `test_conflicting_duplicate_both_rows_quarantined` (reason `"conflicting duplicate"`); `test_counts_reconcile` on both fixtures; `test_bom_and_crlf_parse_same_as_clean`; `test_bad_header_raises`; `test_empty_headword_quarantined`.
- [ ] **Step 3:** Run; FAIL. Implement. Note: an empty POS is quarantined (cannot form identity), while `vern` is imported as `unknown` — this matches the spec's "unmapped → unknown" for non-empty values.
- [ ] **Step 4:** Run; PASS.
- [ ] **Step 5 (real-data gate):** add `test_real_cefrj_counts` and `test_real_octanove_counts` that `unittest.skipUnless(RAW.exists(), "NOT RUN: raw/ missing")`; assert `input == 7799` / `2136`, reconciliation holds, and every `level` ∈ `{A1,A2,B1,B2}` / `{C1,C2}`. Print counts for the report.

### Task 4: CC-CEDICT adapter

**Files:** Create `etl/cedict.py`, `tests/fixtures/cedict_sample.txt`, `tests/test_cedict.py`.

**Interfaces:**
- Consumes: `etl.records`, `etl.normalize`.
- Produces: `parse_cedict(path: Path) -> AdapterResult` (accepts `.txt` or `.txt.gz`). Header `#! key=value` lines go to `AdapterResult.counts`-adjacent metadata: return them via a module function `read_cedict_header(path: Path) -> dict[str,str]`. `fields`: `trad`, `simp`, `pinyin_numbered` (verbatim), `glosses: list[str]` (split on `/`, empty segments dropped, each `clean`ed). `source_key = f"{trad}|{simp}|{pinyin_numbered}"`; `locator = f"line {n}"`; `original_text` is the raw line.
- Entry regex: `^(\S+) (\S+) \[([^\]]*)\] /(.*)/$` — first `[...]` only.

- [ ] **Step 1: Fixture lines (≈12, hand-written):** two readings of 行 (`hang2`, `xing2`), a Hans≠Hant entry, a trad==simp entry, `u:` reading, a decomposed (non-NFC) line, a gloss with `[`/`]`/`:`/`Taiwan pr. [xx]`, a `CL:` gloss, `#` comment lines, a malformed line (no slashes), an empty-gloss line (`/ /`), CRLF endings.
- [ ] **Step 2: Failing tests:** `test_polyphone_gives_two_records_distinct_keys`; `test_nfc_applied_and_original_preserved`; `test_gloss_with_brackets_parsed_by_first_bracket_only`; `test_taiwan_pr_stays_in_gloss_verbatim`; `test_malformed_line_quarantined`; `test_empty_gloss_quarantined`; `test_comments_skipped_not_counted_as_input`; `test_gzip_equals_plain`; `test_counts_reconcile`; `test_header_metadata_read` (`entries`, `date`).
- [ ] **Step 3:** Run; FAIL. Implement (stream the file, never read it whole).
- [ ] **Step 4:** Run; PASS.
- [ ] **Step 5 (real-data gate):** `test_real_cedict_counts`: `input == 125595` (equals header `entries`), `rejected == 0`, reconciliation, `duplicate_collapsed == 0`; assert at least one record has `trad != simp` and one with `u:`.

### Task 5: Loader — normalized rows into content.sqlite

**Files:** Create `etl/load.py`, `tests/fixtures/synthetic_vi.json` (≈3 hand-written, obviously synthetic Vietnamese glosses keyed to fixture lexemes), `tests/test_load.py`.

**Interfaces:**
- Consumes: `schema.create_content_db`, `identity.*`, `normalize.*`, `AdapterResult`.
- Produces: `@dataclass ReleaseMeta(slug: str, version: str, url: str|None, license: str, attribution: str, input_sha256: str, retrieved_at: str)`; `load_en_levels(con, release: ReleaseMeta, result: AdapterResult) -> None`; `load_cedict(con, release: ReleaseMeta, result: AdapterResult) -> None`; `load_synthetic_vi(con, release: ReleaseMeta, path: Path) -> None` (inserts `gloss` rows with `quality='synthetic'`, language `vi`; allowed only when `schema_meta.fixture=='true'`, else `ValueError`); `logical_dump(db_path: Path) -> dict[str, list[tuple]]` (every table, rows sorted).
- Mapping: CEFR-J → `source_release`, `source_record` per parsed row, `lexeme` (`en_identity_key`), `form` for each variant (`kind='variant'`), `level_assignment` (`scale` as given). CEDICT → `lexeme` (`zh_identity_key`, lemma = trad, `locale='zh'`), `form` trad (`script='Hant'`, `kind='lemma'`) and simp (`script='Hans'`, `kind='simplified'`, only if different), `pronunciation` `pinyin-numbered` (verbatim) and `pinyin-marked` (derived; `source_record_id` same, type name makes derivation explicit), `sense` per gloss (`source_sense_key=str(ordinal)`), `gloss` (`language='en'`, `quality='source'`). Level rows for lexemes shared by both CEFR files (same identity key) reuse the lexeme and add a second `level_assignment`.

- [ ] **Step 1: Failing tests:** every inserted row has a `source_record`; FK check clean (`PRAGMA foreign_key_check` empty); 行 produces 2 lexemes; Hans form only when different; no `vi` gloss and no `level_assignment` outside the inputs in a real-style load; `load_synthetic_vi` refuses a non-fixture DB; `test_rerun_logically_equal` (build twice into different files → equal `logical_dump`); `test_ids_stable_when_gloss_changes` (edit a gloss in the fixture, lexeme/sense ids unchanged, gloss row id may change); `test_source_record_unique_per_release`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement with executemany inside one transaction, sorted insertion order. **Step 4:** Run; PASS.

### Task 6: Manifest, pack build and validation

**Files:** Create `etl/pack.py`, `tests/test_pack_build.py`.

**Interfaces:**
- Produces: `class PackError(Exception)`; `build_pack(store_root: Path, db_path: Path, *, pack_id: str, pack_version: str, fixture: bool, locales: list[str], releases: list[ReleaseMeta]) -> Path` (returns `store_root/pack_id/pack_version`; writes into `store_root/.tmp-<uuid>/` then `os.rename`; refuses an existing target with `PackError`; removes the temp dir on any failure); `validate_pack(pack_dir: Path, *, max_bytes: int = 512*1024*1024) -> dict` (returns parsed manifest, raises `PackError`).
- Manifest keys: `formatVersion` (=1), `schemaVersion` (=2), `packId`, `packVersion`, `locales`, `fixture`, `sourceReleases` (slug, version, sha256), `artifacts` (list of `{path, sha256, bytes}` using relative paths, always `content.sqlite`).
- `validate_pack` checks, in order: manifest parses and has all keys; supported `formatVersion`/`schemaVersion`; every artifact path is relative, has no `..`, is not a symlink, resolves inside `pack_dir`; size ≤ `max_bytes` and equals declared; SHA-256 matches; only allowed extensions (`.sqlite`, plus `media/` extensions reserved); opens read-only (`file:...?mode=ro`), `PRAGMA integrity_check == 'ok'`, `foreign_key_check` empty; `schema_meta.schema_version`, `pack_id`, `fixture` agree with the manifest. Never executes SQL from the pack.

- [ ] **Step 1: Failing tests:** `test_build_then_validate_ok`; `test_tampered_db_hash_rejected`; `test_wrong_declared_size_rejected`; `test_unsupported_schema_version_rejected`; `test_path_traversal_artifact_rejected` (`../x`, absolute path); `test_symlink_artifact_rejected`; `test_oversized_rejected` (small `max_bytes`); `test_fixture_flag_mismatch_rejected`; `test_failed_build_leaves_no_partial_pack` (force failure via a bad `db_path`, assert `store_root` has no `pack_id` dir and no `.tmp-*`); `test_existing_target_refused`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.

### Task 7: Activation, rollback, ref resolver, user-data survival

**Files:** Modify `etl/pack.py`; Create `etl/resolve.py`, `tests/test_activation.py`, `tests/test_user_data.py`.

**Interfaces:**
- Produces (`etl.pack`): `activate_pack(store_root: Path, pack_dir: Path) -> None` (validate; copy the pack dir to `store_root/.staging-<uuid>`; re-validate the copy; write `current.json` atomically via temp file + `os.replace` with `{"active": "<pack_id>/<pack_version>", "previous": <old or null>}`; on any failure leave `current.json` untouched and delete staging); `current_pack(store_root: Path) -> Path | None`; `rollback(store_root: Path) -> None` (swap to `previous`; `PackError` if none).
- Produces (`etl.resolve`): `@dataclass Resolution(status: str, lexeme_id: str | None)` with `status ∈ {'active','redirected','unavailable'}`; `resolve_ref(content_db: Path, content_ref: str) -> Resolution` (looks in `lexeme`, then `content_redirect`, else unavailable). Read-only connection.

- [ ] **Step 1: Failing tests (`test_activation.py`):** `test_activate_switches_current`; `test_activate_invalid_pack_keeps_previous` (tamper v2); `test_reactivate_same_version_is_idempotent`; `test_rollback_restores_previous`; `test_activate_does_not_modify_source_pack_dir`.
- [ ] **Step 2: Failing tests (`test_user_data.py`):** build user DB via `create_user_db`; insert a `saved_word` (`content_ref` = a v1 lexeme id), a `card`, two `review_log` rows; record a full logical dump and SHA-256 of the user DB file. Build v1 and v2 packs where v2 **removes** one referenced lexeme and **redirects** another (insert into `content_redirect`). Activate v1 then v2. Assert: user DB file SHA-256 unchanged, review/card IDs unchanged, removed ref → `unavailable` while `saved_word.snapshot_json` is still readable, redirected ref → `redirected` with the new id. Also `test_pack_code_never_opens_user_db_writable` (user DB file mtime and bytes unchanged after the whole sequence).
- [ ] **Step 3:** Run; FAIL. **Step 4:** Implement. **Step 5:** Run; PASS.

### Task 8: CLI, fixture pack, real pack, reconciliation

**Files:** Create `etl/cli.py`, `etl/report.py`, `tests/test_cli.py`.

**Interfaces:**
- Produces: `python3 -m etl.cli build --pack fixture|real [--store processed]`; `report.write_staging(staging_root: Path, slug: str, release: str, result: AdapterResult) -> None` (writes `parsed.jsonl`, `quarantine.jsonl`, `report.json` with counts, reasons histogram, per-level counts, missingness: `vi_glosses=0`, `audio=0`); `report.sha256_file(path: Path) -> str`.
- `--pack real` reads `raw/SHA256SUMS.txt` and `raw/RETRIEVED_AT.txt`, verifies every raw file's SHA-256 before and after the build (abort with non-zero exit if different), refuses to write under `raw/`, and builds `phase0-real/<YYYYMMDD>`. `--pack fixture` uses `tests/fixtures/*` with slugs `fixture-cefrj`, `fixture-octanove`, `fixture-cedict`, loads synthetic vi, builds `phase0-fixture/<YYYYMMDD>`.
- License/attribution strings in `ReleaseMeta` come from the README/header texts recorded in the design doc and are stored in `source_release`.

- [ ] **Step 1: Failing tests (`test_cli.py`, fixture mode):** `test_fixture_build_produces_valid_pack` (calls `validate_pack`, asserts `fixture=true`); `test_fixture_build_twice_logically_equal`; `test_build_refuses_output_under_raw`; `test_staging_reports_reconcile`; `test_attribution_present_in_db` (every `source_release.attribution` non-empty).
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5 (real-data gate, skipUnless raw exists):** `test_real_build_valid_and_raw_unchanged` (hash raw before/after, `validate_pack` OK, `fixture=false`, `vi` gloss count 0, per-source `input == imported + rejected + duplicate_collapsed`), `test_real_build_twice_logically_equal`.

### Task 9: Verification and report

**Files:** Modify `docs/STATUS.md`, `docs/DECISIONS.md`.

- [ ] **Step 1:** Run the full suite: `python3 -m unittest discover -s tests -t . -v`. Record the exact command and the real PASS/FAIL/NOT RUN counts.
- [ ] **Step 2:** Run `python3 -m etl.cli build --pack fixture` then `--pack real`. Record per-source input/imported/rejected/duplicate counts, per-level counts, Octanove conflicting-duplicate count, CEFR-J vs Octanove headword overlap count (report only), CEDICT entries with `Taiwan pr.`, pack sizes, and build times.
- [ ] **Step 3:** Write `docs/STATUS.md`: Phase 0 status, evidence table (check → PASS/FAIL/NOT RUN → command), limitations (fixture ≠ real content; no Vietnamese from real data; no Android/device evidence; TBCL/Tatoeba/Kaikki not started; no git repo). Add language-domain-acceptance checks to the same table: provenance/licenses recorded, Hant/Hans correctness, polyphones, stable IDs, FK, hashes, malformed input, user-data survival.
- [ ] **Step 4:** Update `docs/DECISIONS.md` with the decisions from the spec marked Approved/Implemented, the Octanove duplicate policy outcome, and any deviation from the spec, with reasons. Stop; ask the user before Phase 1 or any further download.

---

## Self-review notes
- Spec coverage: adapters (T3, T4), schema amendments (T1), normalization/identity (T2), loader and logical equality (T5), manifest/validate (T6), activation/rollback/resolver/user data (T7), CLI/real build/immutability (T8), evidence and decisions (T9), real-data gate and NOT RUN semantics (T3, T4, T8). Non-goals unchanged.
- Types consistent: `AdapterResult`, `ReleaseMeta`, `stable_id`, `build_pack`, `validate_pack`, `activate_pack` signatures match their use in later tasks.
- Proportion: signatures and test names only; no function bodies.
