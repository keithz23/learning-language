---
name: language-dictionary
description: "Implement runtime dictionary lookup and interactive reading for English and Mandarin: segmentation, variants, search ranking, pronunciations and glosses. Use for lookup/search behavior, not ETL ingestion."
---

# language-dictionary

Read docs/DATA_CONTRACT.md. Consume canonical data from ETL; derive runtime search keys consistently without creating a second normalization pipeline. Keep raw source text and separate search keys; NFC not blanket NFKC. Use explicit English inflection mappings and Mandarin word segmentation plus longest dictionary match, not single-character-only lookup. Keep Hant/Hans variants and verified regional locale; conversion alone is not Taiwanese. Preserve senses, contextual readings, POS, IPA/Pinyin/Zhuyin distinctions and source meaning language; Vietnamese gloss coverage is optional. Generate no factual meaning silently. Test apostrophes, case, accents, polyphones, variants, unknown tokens, ambiguous matches and search fallback. Show attribution and uncertainty in lookup results.
