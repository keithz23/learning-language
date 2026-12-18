# Light Device Profile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Derive a smaller `…-device` content pack from a verified full pack (same tables/columns/ids, fewer build-only indexes and audit text, added narrow lookup indexes), with measured before/after size and lookup performance.

**Architecture:** `etl/bench.py` (sampling, golden query suite, timing) is built first and run on the unchanged full pack to record the baseline. `etl/device.py` generates the device DDL from `data/schema/content.sql` (explicit allow-lists), copies rows from the full DB, and builds a pack through `build_pack` with profile metadata. `validate_pack` learns the device profile rules. CLI gets `derive-device`.

**Tech Stack:** Python 3.14 stdlib only (`sqlite3`, `hashlib`, `json`, `random`, `statistics`, `unittest`). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-18-phase0_1-device-profile-design.md` (approved 2026-12-18). Read it first; the gates in it are the acceptance criteria. Phase 0 spec/decisions: `docs/superpowers/specs/2026-12-18-phase0-data-foundation-design.md`, `docs/DECISIONS.md`, `docs/DATA_CONTRACT.md`.

## Global Constraints

- Stdlib only. Test command: `python3 -m unittest discover -s tests -t . -v` (focused: `python3 -m unittest tests.test_device -v`). Real-data tests print `NOT RUN: <reason>` and skip when `processed/phase0-real/*` is absent. Never report NOT RUN as PASS.
- `raw/` is read-only; never write under `raw/`. Never modify the full pack, `data/schema/user.sql`, `data/schema/content.sql`, or any Phase 0 fixture (add new files only). `user.sqlite` is never touched.
- Same tables, columns, column types, CHECKs, FKs, primary keys as `data/schema/content.sql` v0.2 (`PRAGMA table_info` equal for every table); all rows and ids identical except the two audit columns (`source_record.original_text`, `source_record.raw_metadata_json` = NULL).
- Device pack: `packId` = `<full packId>-device`, same `packVersion`, manifest `profile: "device"` and `derivedFrom: {packId, packVersion, sha256}`; `schema_meta` keys `profile=device`, `derived_from_pack_id`, `derived_from_pack_version`, `derived_from_sha256`; `fixture` inherited; `schemaVersion` stays 2; `formatVersion` stays 1.
- Removed UNIQUE clauses (exact text in `content.sql`): `form` `UNIQUE(lexeme_id,text,script,locale,kind,source_record_id)`; `sense` `UNIQUE(source_record_id,source_sense_key)`; `gloss` `UNIQUE(sense_id,language,text,source_record_id)`; `pronunciation` `UNIQUE(lexeme_id,type,value,source_record_id)`; `level_assignment` `UNIQUE(lexeme_id,scale,level_label,source_record_id)`; `source_record` `UNIQUE(release_id,source_key)`; `sentence_translation` `UNIQUE(sentence_id,locale,source_record_id)`. Kept: all PRIMARY KEYs, `lexeme.identity_key UNIQUE`, `source_release` UNIQUE, `lexeme_lookup`, `form_lookup`.
- Added indexes (exact names): `form_by_lexeme ON form(lexeme_id)`, `sense_by_lexeme ON sense(lexeme_id)`, `gloss_by_sense ON gloss(sense_id)`, `pronunciation_by_lexeme ON pronunciation(lexeme_id)`, `level_by_lexeme ON level_assignment(lexeme_id)`, `pronunciation_by_value ON pronunciation(type,value)`; then `ANALYZE`.
- Child rows are inserted ordered by parent (`form`,`sense`,`pronunciation`,`level_assignment` by `lexeme_id,id`; `gloss` by `sense_id,id`); others by first column(s).
- Gate thresholds: perf p95(device) ≤ max(1.25 × p95(full), 1 ms) per query class, scanning classes must improve; size gate = device ≥ 15% smaller else stop and report (report, do not ship quietly).
- Errors: `PackError` for pack problems (CLI prints `error: <msg>`, exit 1; usage errors exit 2). Paths with `#`, `?`, `%` must work (use `etl/sqlite_ro.connect_readonly`; for ATTACH build the URI with `Path.resolve().as_uri() + "?mode=ro"`).
- TDD: failing test first (show RED), minimal code, GREEN. No commits by implementers (the controller reviews with snapshot diffs). Decisions appended to `docs/DECISIONS.md` only where a task says so.

## Review Focus

- Deriving from a full pack that fails `validate_pack` or is itself a device/fixture-mismatched pack must refuse before writing anything; an interrupted derive leaves no partial pack/dir in the store.
- A device pack with a leftover non-NULL `original_text`, a missing/extra index, a wrong `profile`/`derivedFrom`, or a mismatched `schema_meta` must fail `validate_pack`.
- A device pack must never validate as a full pack, nor a fixture-derived one as `fixture=false` (and the reverse).
- If `content.sql` changes so an allow-listed UNIQUE clause no longer occurs exactly once, DDL generation must fail loudly (not silently skip).
- Golden lookup results must be compared order-insensitively but completely; a missing row, wrong Hant/Hans form, or changed pinyin must fail the gate.
- Store paths containing `#`, `?`, `%` or spaces.

---

### Task 1: Benchmark harness and baseline on the unchanged full pack

**Files:**
- Create: `etl/bench.py`, `tests/test_bench.py`, `docs/evidence/device-profile-baseline.json` (generated, small)
- Test uses a fixture pack built via `etl.cli.main(["build","--pack","fixture","--store",<tmp>,"--staging",<tmp>])`.

**Interfaces:**
- Produces:
  - `QUERIES: dict[str, tuple[str, str]]` — class name → (SQL with `?` params, param kind: one of `"headword"`, `"form"`, `"lexeme"`, `"sense"`, `"pinyin"`). Classes (exact names): `headword_lexeme`, `form_lookup`, `forms_of_lexeme`, `senses_of_lexeme`, `glosses_of_sense`, `pron_of_lexeme`, `levels_of_lexeme`, `pinyin_search`. SQL as in the design baseline: `SELECT id FROM lexeme WHERE language_code=? AND lookup_key=?`; `SELECT lexeme_id FROM form WHERE lookup_key=?`; `SELECT id,text,script,locale,kind FROM form WHERE lexeme_id=?`; `SELECT id,source_sense_key FROM sense WHERE lexeme_id=?`; `SELECT id,language,text,quality FROM gloss WHERE sense_id=?`; `SELECT id,type,value FROM pronunciation WHERE lexeme_id=?`; `SELECT scale,level_label FROM level_assignment WHERE lexeme_id=?`; `SELECT lexeme_id FROM pronunciation WHERE type='pinyin-numbered' AND value=?`.
  - `make_sample(db_path, *, seed=1, n_en=150, n_zh=150, n_pinyin=50) -> dict` — deterministic (sort candidate ids, then `random.Random(seed)`), keys `headwords` (list of (language_code, lookup_key)), `forms` (lookup_keys, zh Hant and Hans), `lexemes` (ids), `senses` (ids), `pinyin` (values). Smaller counts if the DB has fewer rows.
  - `golden(db_path, sample) -> dict[str, list]` — per class, a sorted list of result rows for every sample item (complete, JSON-able lists).
  - `plans(db_path, sample) -> dict[str, str]` — `EXPLAIN QUERY PLAN` detail text per class (first sample item).
  - `bench_pack(db_path, sample, *, runs=5) -> dict` — per class `{median_ms, p95_ms, n}` using a fresh read-only connection per sample item (warm OS cache; say so in the output as `"cache": "warm"`), plus `open_ms`, `size_bytes`, `by_object_mb` (dbstat, top 20), and `plans`.
  - `compare(full: dict, device: dict) -> dict` — per class `{ok, full_p95, device_p95}` applying the perf gate; classes whose full plan contains `SCAN` must also have a device plan without `SCAN` and `device_p95 <= full_p95`.
  - `python3 -m etl.bench --pack <pack dir> --out <json>` writes the bench JSON.

- [ ] **Step 1: Write failing tests** (`tests/test_bench.py`): `make_sample` is deterministic across two calls and handles a tiny fixture DB (fewer than n items); `golden` returns the same dict twice; `bench_pack` returns all 8 class names with numeric medians; `compare` flags a device p95 slower than `max(1.25×full, 1 ms)` as `ok=False`, and flags a scanning full class whose device plan still scans; `QUERIES` has exactly the 8 names.
- [ ] **Step 2:** Run `python3 -m unittest tests.test_bench -v` → FAIL (module missing).
- [ ] **Step 3:** Implement `etl/bench.py` per Interfaces (stdlib; read-only connections via `connect_readonly`; timings via `time.perf_counter`).
- [ ] **Step 4:** Run `python3 -m unittest tests.test_bench -v` → PASS.
- [ ] **Step 5 (controller, real data):** `python3 -m etl.bench --pack processed/phase0-real/20261218 --out docs/evidence/device-profile-baseline.json` on the UNCHANGED full pack; the JSON must show `senses_of_lexeme` and `pinyin_search` plans containing `SCAN`. Record the file's sha256 in `.superpowers/sdd/phase0/progress.md`.

### Task 2: Device DDL generation and database derivation

**Files:**
- Create: `etl/device.py`, `tests/test_device.py`

**Interfaces:**
- Consumes: `etl.schema.CONTENT_SQL`, `etl.sqlite_ro.connect_readonly`, `etl.bench` (tests only).
- Produces in `etl/device.py`:
  - `REMOVED_UNIQUE: list[tuple[str, str]]` (table, exact clause) and `ADDED_INDEXES: list[tuple[str, str]]` (name, `CREATE INDEX …` SQL) exactly as in Global Constraints; `AUDIT_COLUMNS = {("source_record","original_text"), ("source_record","raw_metadata_json")}`.
  - `device_ddl() -> str` — reads `content.sql`, removes each clause (pattern `,\n  <clause>\n);` → `\n);`), asserts each occurs exactly once (`ValueError` otherwise), appends `ADDED_INDEXES`.
  - `derive_db(full_db: Path, out_db: Path, *, pack_id: str, derived_from: dict) -> None` — creates `out_db` from `device_ddl()`, `PRAGMA foreign_keys=OFF` during copy, `ATTACH` the full DB read-only (percent-encoded URI, `uri=True`), `INSERT INTO main.<t>(cols) SELECT cols FROM full.<t> ORDER BY …` for every table except `schema_meta` (audit columns selected as `NULL`), writes `schema_meta` = full's rows with `pack_id` replaced plus `profile=device`, `derived_from_pack_id`, `derived_from_pack_version`, `derived_from_sha256`; `ANALYZE`; `foreign_key_check` and `integrity_check` must be clean else `ValueError`.
  - `table_digest(con, table, exclude=()) -> str` — sha256 over rows ordered by all columns (excluding named columns), for equivalence tests.

- [ ] **Step 1: Write failing tests** (build a fixture full pack with `etl.cli.main`, then derive the DB): table_info equal for every table; index set (non-auto) equals `{lexeme_lookup, form_lookup} ∪ ADDED_INDEXES` names and no `sqlite_autoindex_*` other than PRIMARY KEY/`lexeme.identity_key`/`source_release` ones; for every table `table_digest` equal between full and device excluding the audit columns; audit columns all NULL in device and non-NULL in full for the fixture; ids identical; schema_meta values; `device_ddl()` raises `ValueError` if `content.sql` text lacks a clause (monkeypatch the reader); a copy that drops one row fails the digest test (mutation proof); path containing `#` and a space works.
- [ ] **Step 2:** Run `python3 -m unittest tests.test_device -v` → FAIL.
- [ ] **Step 3:** Implement `etl/device.py` per Interfaces.
- [ ] **Step 4:** Run `python3 -m unittest tests.test_device tests.test_bench -v` → PASS.

### Task 3: Device packs — build, validate, CLI

**Files:**
- Modify: `etl/pack.py` (`build_pack` optional kwargs `profile: str|None=None`, `derived_from: dict|None=None`; `validate_pack`/`_check_db` device rules), `etl/cli.py` (`derive-device`), `etl/device.py` (`derive_device_pack`)
- Test: `tests/test_device.py`, `tests/test_cli.py` (add cases; do not edit existing ones)

**Interfaces:**
- Consumes: Task 2 functions, `build_pack`, `validate_pack`, `PackError`.
- Produces: `derive_device_pack(full_pack_dir: Path, store_root: Path) -> Path` — `validate_pack(full)` first (a pack with a `profile` key is refused: "already a device pack"); derive into a temp DB outside the store; `build_pack(store_root, tmp_db, pack_id=f"{packId}-device", pack_version=same, fixture=same, locales=same, releases=<from manifest sourceReleases>, profile="device", derived_from={"packId","packVersion","sha256"})`; temp files removed on any failure; existing target refused (`PackError`). `validate_pack` rules when `profile` present: must equal `"device"`; `derivedFrom` a dict with string `packId`,`packVersion`,`sha256` (64 hex); `schema_meta.profile`/`derived_from_*` must match; non-auto index set must equal the device set exactly; no non-NULL `source_record.original_text`/`raw_metadata_json`; `packId` must end with `-device`. A pack without `profile` whose `schema_meta` has `profile` is refused. CLI: `python3 -m etl.cli derive-device --source <pack dir> [--store processed]` prints `device pack: <path>` and `size: full=<bytes> device=<bytes> saved=<pct>%`; refuses `--store` under `raw/` (exit 2); `PackError` → `error:` exit 1.

- [ ] **Step 1: Write failing tests:** derive from the fixture full pack → `validate_pack` OK, manifest has `profile`/`derivedFrom`, `fixture` inherited true, `packId` ends `-device`; each of {leftover `original_text`, missing index, extra index, wrong profile value, tampered `derivedFrom`, `schema_meta` mismatch, device pack lacking `-device` suffix, non-device pack carrying `schema_meta.profile`} fails `validate_pack` with `PackError`; deriving from a device pack, from a tampered full pack, onto an existing target all refuse and leave the store byte-identical (no `.tmp-*`); activation + `resolve_ref` + the existing user-data scenario (saved ref resolves, removed ref → unavailable with snapshot, redirected ref → new id; `user.sqlite` bytes unchanged) work with the device pack as the replacement pack (reuse `tests/helpers.py` patterns; add a new test class, do not edit existing tests); CLI exit codes 0/1/2 and no traceback; store path with `#`, `?`, `%`.
- [ ] **Step 2:** Run the new tests → FAIL.
- [ ] **Step 3:** Implement. Keep `validate_pack` unchanged for packs without `profile` (all Phase 0 tests must still pass).
- [ ] **Step 4:** Run the full suite (`python3 -m unittest discover -s tests -t . -v`) → PASS (expect the Phase 0 count of 198 plus new tests, 0 skipped when `raw/`+`processed/` exist).

### Task 4: Real-data equivalence, lookup-quality and performance gates (tests)

**Files:**
- Modify: `tests/test_device.py` (add `RealDeviceTests`; skip with `NOT RUN: processed/phase0-real missing` when the real full pack is absent)

**Interfaces:**
- Consumes: Tasks 1–3. Real full pack found as the newest dir under `processed/phase0-real/`; derive into a temp store (never `processed/`).

- [ ] **Step 1: Write the gates as tests** (they run on the real pack): row counts and `table_digest` equal per table (excluding audit columns) — real counts must match STATUS.md (lexeme 135,352, form 213,707, gloss 199,606, pronunciation 251,190, level_assignment 9,853, source_record 135,448); audit columns NULL in device; ids identical; zh lexeme count 125,595 and none lacking a Hant form; `golden(full) == golden(device)` for the seeded sample; plans for the 8 classes contain no `SCAN` on the device; `compare(bench_full, bench_device)` all `ok`; `PRAGMA integrity_check`/`foreign_key_check` clean; size reduction ≥ 15% else the test FAILS with the measured numbers in the message; two derives are logically equal.
- [ ] **Step 2:** Run → FAIL only for reasons that are real (not missing helpers). If a gate fails on real data, report the measured numbers; do not weaken a threshold.
- [ ] **Step 3:** Fix implementation defects the gates reveal (not thresholds). Run `python3 -m unittest tests.test_device -v` → PASS or report DONE_WITH_CONCERNS with the numbers.

### Task 5 (controller): Official run, evidence and documentation

- [ ] Run `python3 -m etl.cli derive-device --source processed/phase0-real/20261218` → `processed/phase0-real-device/20261218`; `python3 -m etl.cli derive-device --source processed/phase0-fixture/20261218` likewise.
- [ ] Run `python3 -m etl.bench --pack processed/phase0-real-device/20261218 --out docs/evidence/device-profile-after.json`; confirm `raw/` and the full pack sha256 unchanged.
- [ ] Update `docs/STATUS.md` (before/after size table, per-class p95 table, gate table with PASS/FAIL/NOT RUN, Android = NOT RUN) and `docs/DECISIONS.md` (device profile decision, omitted fields/indexes, thresholds, calls). Full suite result recorded with command and count.
- [ ] Final whole-change review (opus) per SDD final-review; one fix wave if needed; stop and ask before Phase 1 design resumes.
