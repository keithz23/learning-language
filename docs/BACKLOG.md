# Backlog — non-blocking findings

Source: per-task, final and scoped reviews of Phase 0 and Phase 0.1 (2026-12-18). None blocks Phase 1. "Gate" = must be decided before the named work starts. Items already fixed are not listed.

## Gate: Phase 1 import / validator design
- **Table-level DDL is not validated** (CHECK, FOREIGN KEY, which column carries UNIQUE; `sqlite_*` tables) for device packs, and full packs have no schema check at all. Compare normalised table SQL as already done for indexes.
- **Pack manifest is self-attesting** (sha256, no signature); forged `derivedFrom`/`fixture` claims and recomputed-hash edits pass. Phase 1 runtime must not assume child rows are unique (device pack has no UNIQUE guards).
- **Import cost:** `validate_pack` runs `integrity_check` + sha256 on source and staging copy per activation; budget on-device time and ≈2–3× pack size scratch space.
- Re-activating the same id/version with different content is refused (done); a `previous` pack whose directory was deleted still gets recorded (rollback then raises `PackError`); no fsync of copied files before `current.json`; `.staging-*`/`.tmp-*` sweep is single-process only; stray `.tmp-*` after SIGKILL is never swept.
- Raw `OSError`/`sqlite3.Error` from some pack functions (`copytree`, `rename`, `build_pack` before the derive mapping) do not all become `PackError`; define one error contract for Phase 1 callers.

## Dictionary / search (language-dictionary owns)
- Prefix search: `LIKE 'ab%'` cannot use the BINARY index; use a range (`>= 'ab' AND < 'ac'`) or `GLOB`.
- Not indexed: search by gloss text (needs FTS5 or derived key), toneless / space-insensitive pinyin (needs derived keys), browse by level, search by `lemma`; Chinese segmentation not implemented.
- 16 real `pinyin-marked` values still contain tone digits (`qian1wa3`, `Shuāng 11`); tokenisation splits on spaces only.
- English: `en|Headword|pos` identity keeps case, so `March`/`march` are separate lexemes; cross-source matching must handle case. A variant form equal to its lemma is skipped; `E-mail`/`e-mail` give two variants with the same lookup key (harmless).
- 43 Octanove rows (differing-level duplicates) are quarantined pending a level policy.
- Vietnamese glosses (Kaikki-vi or user-owned data), TBCL, Tatoeba: not started; no Taiwan-verified readings.

## Pack format
- Manifest lacks license/attribution fields (DB has them in `source_release`); no list of omitted fields in a device pack (documented in DECISIONS only).
- No CHECK on `script`/`locale`; `locales` in the manifest is not validated.
- A fixture pack can be activated; add an activation policy hook.
- Activated files are not made read-only (DATA_CONTRACT: "mark content DB read-only").
- Device pack bytes embed the writer's SQLite version: byte-identity is per SQLite build; hashes may differ across machines.
- Further size levers if 266 MiB is too heavy on devices: integer row keys / `WITHOUT ROWID` (second schema), dropping `source_record` columns entirely.
- `pack.py` (≈450 lines) and `device.py` (≈250) duplicate some schema knowledge (`AUTO_UNIQUE_TABLES`, `_COPY_ORDER`, expected meta keys) and import each other lazily; split activation/current-pointer code into its own module when next touched. `table_digest` / `logical_dump` interpolate table names (trusted callers).
- `derive_db` records `derivedFrom.sha256` from the validated manifest, not from the bytes actually attached (local race only).

## ETL / adapters
- First-bracket regex in CC-CEDICT lines not discriminated by a fixture; no uppercase-pinyin, NBSP or trailing-blank-line fixtures; invalid UTF-8 fails the build loudly (documented) instead of quarantining.
- `load.py`: `_FORM.replace("INSERT","INSERT OR IGNORE")` hack; release-insert idempotency contract unstated.
- CLI: `--staging` equal to or under `--store` is not refused; fixture mode ignores `--raw`; files in `raw/` not listed in `SHA256SUMS.txt` are ignored; `raw/SHA256SUMS.txt` lists itself with a hash that can never match (skipped).
- Octanove/CEFR-J: "one level per word per scale" is asserted by a real-data test, not enforced by the loader.

## Tests
- No KeyboardInterrupt cleanup test for the VACUUM path; clustering test omits the `lexeme` parent table; one real-gate assertion (user.sqlite bytes unchanged) cannot fail because activation never opens it; gate 2 reads its expected index names from `ADDED_INDEXES`; ANALYZE test only fails by error when removed; integrity-check failure is mocked, not real corruption.
- `test_golden_complete` does not assert that each sample item's params appear in the golden output.
- Full suite takes ≈3.5 min (real-data gates ≈85 s): consider a fast/slow split before the suite grows.

## Evidence still NOT RUN
- Android device/emulator behaviour, airplane mode, import interruption, cold-cache lookup timings (Phase 1).
