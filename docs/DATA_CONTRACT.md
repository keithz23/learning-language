# Canonical data contract v0.1 (candidate)

## Purpose and boundaries
One content model for English and Mandarin, Vietnamese glosses, and shared study features. Separate exercise generation from factual source data. This is not a claim the upstream corpora are complete or cross-linked.

## Dictionary dataset versus learning dataset (added 2026-12-19; learning pack schema, builder and validator implemented in Phase 6.2 slice B, no content shipped yet)
- **Dictionary dataset** = the content pack (`content.sqlite`): comprehensive lexical data for search, lookup and tap-to-lookup. Enrichment (definitions, IPA, zhuyin, sentences, levels from permitted sources) adds rows to existing tables and does not change the schema.
- **Learning dataset** = a separate, curated pack (`learning.sqlite`, schema `data/schema/learning.sql`, manifest `packKind: learning`, validator `etl.learning.validate_learning_pack`; never validated by the dictionary `validate_pack`): topics, lessons and lesson items referencing dictionary lexemes by stable id (resolved through `content_redirect`). It is never required to cover every lexeme and may be rebuilt, withheld or removed without touching the dictionary or `user.sqlite`.
- Evidence classes for every educational metadata item: `source` (stated by the source for this item), `mapped` (deterministic rule from a source label, rule id stored), `reviewed` (a person checked it; reviewer and date stored), `inferred` (heuristic, not shown as fact), `generated` (model output, never shipped), `missing`. Only `source`, `mapped` and `reviewed` are displayed as fact. Existing `quality` values (`source`, `verified`, `unverified`, `synthetic`) stay valid.

## English definitions (Phase 7.1, 2026-12-19)
- Open English WordNet 2026 (CC BY 4.0, derived from Princeton WordNet) fills `sense.definition` with `definition_language = 'en'` for existing English lexemes only. It never creates lexemes or levels and is never written to `gloss` (translations stay separate; there are still no Vietnamese glosses).
- Match rule (`etl/oewn.py`): lemma + part of speech. Noun/verb/adverb map to WordNet n/v/r, adjective to a and s; pronoun, preposition, determiner, conjunction, number, interjection and auxiliaries have no WordNet part of speech and stay without a definition. Exact-case lemma wins; case-folded match only when there is no exact one. No stemming or inflection guessing.
- Senses keep WordNet's order (`source_sense_key = <ordinal>|<oewn sense id>|<identity key>`); each sense has its own `source_record` (entry id, synset id) in the `oewn` release.
- Real coverage of the 9,853 level assignments (see STATUS): 94.2% have at least one definition.

## License and redistribution gate (added 2026-12-19)
- Before any ingest record the license page read, the date, and the redistribution conclusion in docs/evidence/. A source with no verified redistribution right is not bundled; if the user supplies their own copy it may produce a pack whose manifest says `redistributable: false`, kept out of git and out of any shared APK.
- Restricted on the evidence read: TBCL (NAER), TOCFL word lists and CCCC list (all rights reserved), ivankra/tocfl (no license). MOE dictionaries are CC BY-ND 3.0 TW: verbatim only, no edits or merged rewrites. Tatoeba licenses are per sentence and require author attribution; audio per contributor. CC BY-SA sources (CC-CEDICT, Octanove, Wiktionary-derived) carry share-alike.
- Independently curated beginner content is allowed where legally appropriate: a human reviewer selects from permitted sources by documented criteria; the result is labeled "Starter (curated)" (scale name `starter-curated`), keeps source provenance, and is never presented as, mapped to, or derived from an official TOCFL/TBCL/TOEIC level.

## Data layers
1. raw/<source>/<release>/ : original files + source metadata and SHA-256; read-only; never tracked in git.
2. staging/<source>/<release>/ : parsed records and validation/quarantine log; keep input line/row/source ID and raw key.
3. normalized/ : canonical objects with source pointers. Build an identity map and explicit cross-source links; never overwrite conflicting records.
4. processed/<pack-id>/<version>/ : immutable versioned SQLite DB, audio assets, manifest. Runtime needs no network.
5. user.sqlite : personal vocabulary status, cards, review history and study data; separate from content.

## Source registry and adapters
For each actual release record exact URL, version or release date, retrieved date, input SHA-256, license/terms URL, attribution, allowed use, script/locale and record counts.
- A candidate in SOURCES.json is not consent to download or import.
- Inspect sample rows and headers, not guessed column positions. Validate actual license; audio can have separate rights.
- CEFR-J: map word/POS/CEFR level from actual CSV; use CEFR scale and source wording. Not official TOEIC vocabulary.
- TBCL: **restricted** (see the license gate); no ingest unless redistribution rights are verified or the user supplies a local copy for a non-redistributable pack. If ingested, parse the actual XLSX/ODS, preserve the original TBCL level/sheet, do not map to CEFR automatically.
- CEFR-J thematic columns (`CoreInventory 1`, `CoreInventory 2`, `Threshold`): topic candidates for roughly 28% of rows (nouns, A1–B2). Map only through a reviewed label table with rule ids; quarantine stray values; never present them as one official taxonomy.
- MOE dictionary (CC BY-ND 3.0 TW): store verbatim with attribution; link by key; never rewrite.
- CC-CEDICT: parse traditional/simplified [numbered pinyin] /glosses/; do not conflate entries with differing readings or senses. Add both script forms.
- Kaikki: stream JSONL; read sense/POS, tags, pronunciations, translations where present. Filter relevant languages; Vietnamese glosses may be absent. Respect licenses.
- Tatoeba: join sentence ID and translation links; use reviewed/suitable sentences where possible. Validate audio licenses; do not assume every Mandarin recording is Taiwanese.
- Common Voice, LibriSpeech: use supplied split/metadata/audio file path, transcript and source record IDs; verify files, licenses, and the relevant locale. Do not treat speech research corpora as graded course material.
- User-owned/allowed Anki/CSV: import vocabulary and user notes; no fabricated official exam or proprietary textbook data. Preserve original source label.

## Canonical rules
- Use Unicode NFC for canonical text; retain original source text. Do not blanket-normalize NFKC or strip tone marks.
- Use BCP47 locale tags: en/en-US/en-GB as supported, zh or zh-Hant when region unknown, zh-Hant-TW only when verified; use vi for Vietnamese. Record script separately: Latn, Hant, Hans.
- English display preserves capitalization; separate search keys (Unicode casefold, trim, normalized punctuation where justified). Support inflections via explicit form mapping. Do not stem all words into a single lemma.
- Mandarin display defaults to Traditional; store Simplified and regional variants as separate forms. Conversion via OpenCC is a derived form, never proof of Taiwan vocabulary or pronunciation. Keep original reading and source. Pinyin and Zhuyin are different pronunciation types. Numbered vs marked pinyin may have a derived searchable form.
- POS normalized with mapping and original POS preserved in source record metadata. Unknown stays unknown. Do not invent a Vietnamese gloss, frequency, level, or audio.
- Preserve separate senses, pronunciations, translations, usage/register, regional variants. Merge lexemes only after verified identity; uncertain matches quarantine/manual-review. Keep multiple definitions side by side.
- Levels are source-specific (CEFR-J, Octanove, TBCL, study deck labels, `starter-curated`). Maintain provenance and no fabricated mapping; curated lists are not official levels.
- For all generated examples/translation, explicitly mark synthetic or unverified; do not label as authentic source material. Keep them out of curated default content until reviewed.

## Identity and provenance
- Stable source key: (source slug, source-assigned ID), or a deterministic normalized natural key with collision policy where no ID exists. Keys must not include mutable attributes/release version. Use persistent identity map for unstable sources; if no reliable key, mark for review rather than fuzzy-merge.
- Source release key includes version/hash. Record source record key and original content/row locator. Use stable lexeme IDs (e.g. UUIDv5 of a persistent verified identity key); do not derive from gloss or mutable level.
- Lexeme := language-neutral entity for a verified lexical identity within language/locale; homographs may have multiple IDs. Forms, senses, readings, translations, levels, sentences and links reference it.
- Maintain stable ref redirects for deliberate merges/replacements. A missing ID in a newer pack is not grounds to delete a saved card; preserve its snapshot, mark unavailable, and reconcile explicitly.
- Foreign keys cannot span SQLite databases; validate user content refs at runtime without deleting old review history.

## Content pack contract
Suggested pack directory:
  manifest.json
  content.sqlite
  media/<sha256>.<extension>

Manifest must declare formatVersion, schemaVersion, packId, packVersion, locales, fixture flag, source releases and artifact list of relative path + SHA-256 + size bytes. Preserve attribution inside DB and pack.
Validate hashes, path containment, file sizes, supported schema, MIME/allowed extensions, SQLite integrity and foreign keys before activation. Treat input as untrusted: no SQL scripts executed from pack, no absolute/parent paths, symlink entries, archive traversal or oversized files. Copy into temporary staging; activate only after verification, rollback on error. Keep last known good pack if possible. Mark content DB read-only; user DB remains writable.

## Data quality gate
- Parse source encoding and header; count input, imported, rejected, duplicates, ambiguous, missing translations/audio, per locale and level.
- Every imported factual row must have a source record. Report unresolved mapping and absent data; no made-up completion.
- Same inputs/config yield logically identical canonical rows and stable IDs on rerun; sorted outputs; do not require byte-identical SQLite file when build timestamps/layout differ.
- Assert foreign keys, uniqueness, non-empty required fields, valid language/script, audio path/hash. Test malformed row/quarantine and normalization edge cases (apostrophe, accents, polyphones, Hans/Hant, duplicate lemma).
- Verify separate user DB survives pack replacement; card and review IDs persist. Test missing ref and redirected ref.
- Use fixtures first, then small licensed real-data sample, then explicit full data build. Keep test packs out of production and UI label clearly.
- FTS5 optional depending on platform support. Index lookup keys and implement tested fallback query path. Chinese tokenizer must work with words/longest matches; no assumption spaces delimit words.

## Suggested implementation boundary
ETL Python on Mac builds portable pack. Android only validates/reads pack; use pure TS shared logic and platform-specific filesystem/SQLite adapters. Avoid runtime bulk import. Start with manual offline file transfer. User export/import and any later sync must keep stable IDs and reconcile conflicts; do not copy a live SQLite DB without safe backup/checkpoint. Android cloud backup is off; the policy and the requirements for a future owner-controlled backup are in `docs/PRIVACY.md`.

## Authored reading content (Phase 8 content track)
Original passages are authored as reviewable drafts in `curriculum/reading/<lang>/<slug>.json` and assembled into a reading pack (`reading.sqlite` v1) by `etl.content` + `etl.reading`. Draft fields beyond the pack schema (`grammar`, `audio`, `explanationVi`) are validated and kept, not packed. Evidence: vocabulary references and questions ship as `reviewed` only after a named person approved that facet; sentence translations (Vietnamese) likewise. `generated` never ships. AI-assisted drafts record `generation.method`; the curated level is `reading-curated` / "Reading (curated)" with labels `Beginner 1|2`. See `docs/CONTENT_REVIEW.md`.


## Audio packs and listening data (Phase 9)
- `audio.sqlite` + `manifest.json` (`packKind: "audio"`, formatVersion 1, schemaVersion 1) is a separate pack kind. Clips point at reading passages by stable id and sentence ord; `reading.sqlite` v1 is unchanged. Licensing/provenance per clip is mandatory. A production pack holds only approved, **recorded** audio; machine-generated (`tts-generated`) or unreviewed audio exists only in a labelled fixture/preview pack, which the bundling gate refuses. Locales: en-US, en-GB, zh-TW (zh-CN never substitutes). Details and review flow: `docs/AUDIO_PACKS.md`.
- Evidence class `generated` is never shipped: that now also covers synthesized speech.
- `user.sqlite` v8 (`008_listening.sql`, additive): `listening_state`, `dictation_attempt`, `shadow_recording` (metadata only; recordings are private files on the device and never leave it). Listening time reuses `study_session`.
- Recordings and pronunciation: no score or accuracy claim is stored or shown.

## Grammar packs and user schema v9 (Phase 10)
- **Pack:** `grammar.sqlite` + `manifest.json`, keys exactly `formatVersion, packKind("grammar"), schemaVersion(1), packId, packVersion, languages, fixture, redistributable, dictionaryPack{packId,minPackVersion}, readingPack{...}|null, artifacts[{path:"grammar.sqlite",sha256,bytes}]`. Tables: `gr_meta, concept, prerequisite, example, mistake, exercise, concept_vocab, concept_passage`. Stable ids: `concept = stable_id("grammar-concept", key)`, `exercise = stable_id("grammar-exercise", key, exKey)`, passages by the reading pack's stable passage id, vocabulary by dictionary lexeme id. Production = every concept `approved` with reviewer and date; preview = `fixture:true`, `review_status='preview'`. Levels: scale `grammar-curated`, labels Foundation 1-3 (never an official scale).
- **User DB v9** (`009_grammar.sql`): `exercise_attempt` (grammar + reading attempts with prompt/expected snapshots), `grammar_state`, `grammar_review_log`, `mistake_dismissed`. Additive; vocabulary `card`/`review_log` unchanged; study time shares `study_session`. Plan preferences use `setting` keys `plan_focus|plan_langs|plan_first|plan_size`.
- Provenance: drafts are `project-original-drafts` (AI-assisted, pending). No external grammar corpus is used or bundled.

## Curriculum pack (Phase 11)
- **Pack:** `curriculum.sqlite` + `manifest.json`, keys exactly `formatVersion, packKind("curriculum"), schemaVersion(1), packId, packVersion, languages, fixture, redistributable, dictionaryPack{...}, readingPack{...}|null, grammarPack{...}|null, artifacts[{path:"curriculum.sqlite",sha256,bytes}]`. Tables: `cu_meta, goal, path, level, unit, unit_prereq, lesson, activity, activity_word, assessment, assessment_item`. Stable ids: `stable_id("curriculum-unit|goal|path|level|lesson|activity", key...)`. It copies no content: grammar by concept/exercise id, passages by reading-pack passage id, words by dictionary lexeme id. Levels: scale `curriculum-curated`, labels Foundation 1-3 (never an official scale). Production = every unit approved on all 7 facets with reviewer and date; preview = `fixture:true`.
- **User DB v10** (`010_curriculum.sql`): `curriculum_activity_state(language_code, activity_id, unit_id, unit_key, kind, state done|skipped, note, at_utc)` and `curriculum_assessment_attempt(...)`. Additive. Plan preferences add `setting` keys `plan_minutes, plan_path, plan_weight_en|zh, plan_paused_en|zh, plan_target_en|zh`.
- Installed packs live in `<documents>/<kind>-packs/<id>/<version>/` with `manifest.json` written last; `.tmp-*` and `.old-*` folders are install scratch and are removed by recovery.
- Provenance: `project-curriculum-unit-drafts` in `docs/SOURCES.json` (AI-assisted drafts, pending). No external course, textbook or exam list is used.
