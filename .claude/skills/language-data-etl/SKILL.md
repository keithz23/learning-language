---
name: language-data-etl
description: "Build reproducible ETL adapters for English, Traditional Chinese, Vietnamese glosses, transcripts and audio. Use when acquiring, importing, normalizing, deduplicating or validating datasets."
---

# language-data-etl

Read docs/DATA_CONTRACT.md and docs/SOURCES.json. Confirm actual file, source release, license, attribution, checksum and header/sample; do not presume schema. Stage raw immutable inputs; use streaming for JSONL/TSV and small fixture tests. Normalize NFC, language/script, forms, POS, readings and source labels; keep raw and provenance; do not invent glosses or levels. Deduplicate only proven identities, quarantine ambiguity, retain sense distinctions; maintain stable keys across updates. Use adapter-level parsing and canonical validation. Emit counts, rejection reasons, missingness, source metadata and sample records. Give normalized rows to language-sqlite-packs; that skill owns schema/pack activation. Build a fixture pack before requesting bulk data. Verify logical rerun equality and stable refs.
