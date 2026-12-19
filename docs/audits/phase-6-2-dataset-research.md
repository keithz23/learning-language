# Phase 6.2 — Dataset research, coverage and gap analysis

Date: 2026-12-19. Research only: web pages and READMEs were read; **no dataset was downloaded**; no schema, pack or app file was changed. Web findings were gathered by read-only fetches and are cited by page; anything I could not read from an authoritative page is marked **UNVERIFIED**. This is a license *reading*, not legal advice.

## 0. Correction to the Phase 6.1 audit

The 6.1 audit said "topic data does not exist in any bundled source". That was wrong. The raw CEFR-J 1.5 file has three thematic columns (`CoreInventory 1`, `CoreInventory 2`, `Threshold`). The ETL kept them in the **full** pack (`source_record.raw_metadata_json`, present on all 7,799 CEFR-J rows) and dropped them from the **device** pack (the field is NULL there). So English topic tags exist locally for a subset of words and can be recovered with no new download. `docs/audits/phase-6-feature-audit.md` is amended accordingly. Everything else in that audit stands.

## 1. Dataset source and licensing matrix

Status key: **READ** = the license statement was read on an authoritative page; **UNVERIFIED** = not found or not readable. "Redistribute in an APK" is the question that matters because the app bundles its data.

### English

| Source | Gives | Size / format (as shown) | License as read | Redistribute in APK | Verdict |
|---|---|---|---|---|---|
| CEFR-J Wordlist 1.5 (in repo) | levels A1–B2, POS, 3 thematic tag columns | 7,799 rows, CSV | Free for research and commercial use with citation (Tono Lab, TUFS), READ on cefr-j.org and the repo README. Site now offers **v1.6** (2020-03); the repo copy is 1.5 | Yes with citation. Modification allowed if cited | **Use** (already in pack). Check 1.6 delta before upgrading |
| Octanove C1/C2 1.0 (in repo) | C1/C2 levels | 2,136 rows | CC BY-SA 4.0, READ on the openlanguageprofiles README (repo lists no LICENSE file) | Yes, share-alike | **Use** (already in pack) |
| Open English WordNet 2026 | definitions, POS, synonyms, sense relations | 161,925 words, 120,579 synsets; LMF XML/JSON/WNDB; download size not shown | **CC BY 4.0**, derived from Princeton WordNet; attribution to both; Princeton notice must stay (READ on the OEWN repo LICENSE.md and WNDB_License.txt). Princeton's own license page returned 403 | Yes with both attributions | **Best candidate for English definitions**: clearest license. Limits: terse and fine-grained sense splits, no IPA, no Vietnamese |
| Kaikki / Wiktextract (English Wiktionary) | glosses, IPA, examples, translations, categories/topics | raw all-language 24.8 GB (2.9 GB gz); English-only extract 3.2 GB, marked deprecated | **No license named on any kaikki page** (UNVERIFIED). Underlying Wiktionary text is CC BY-SA 4.0 and GFDL, READ on Wiktionary:Copyrights (which calls itself outdated). Kaikki asks for citation of Ylonen, LREC 2022 | Probably under BY-SA terms, not confirmed for the extract | **Candidate, large.** Not downloadable without approval; sizes are far above "small". Whether `translations` carry `vi`/`zh` codes: UNVERIFIED |
| Vietnamese Wiktionary via Kaikki (`vi-extract`) | Vietnamese-language entries/definitions | 273 MB (33 MB gz), dump 2026-12-02 | Not named on page (UNVERIFIED); underlying text CC BY-SA/GFDL | Same caveat | **Candidate, modest size.** Coverage of our 9,757 English headwords is unknown and must be measured before any plan relies on it |
| Tatoeba | sentences, translation links, Mandarin transcriptions, audio list | weekly dumps; sizes not shown | Default CC BY 2.0 FR; some CC0; some Tanaka Corpus public domain; audio license per contributor; **license is per sentence and not in the sentence file** (READ on the downloads page and terms). Attribution needs the author's username (detailed export) | Yes with per-author attribution; non-commercial audio possible | **Candidate for examples.** Needs the detailed export for attribution; Vietnamese/Mandarin counts UNVERIFIED |
| NGSL | frequency-based core word list | — | The original domain now serves unrelated casino content; no legitimate page found (UNVERIFIED) | — | **Do not use** until the original authors' terms are found |
| Oxford 3000/5000, English Vocabulary Profile, Cambridge lists | leveled lists | — | Not checked; known to be publisher-owned | No | **Excluded** (not open) |

### Traditional Chinese / Taiwan

| Source | Gives | Format / size | License as read | Redistribute in APK | Verdict |
|---|---|---|---|---|---|
| CC-CEDICT 2026-12-17 (in repo) | Hant/Hans, pinyin, English glosses | 125,595 entries | CC BY-SA 4.0, READ (cc-cedict.org). No zhuyin field described | Yes, share-alike | **Use** (already in pack) |
| TBCL, NAER (bcoct.naer.edu.tw/MTSS) | main word list by level, characters, affixes, extended words, grammar points; data version 20261130 | query interface; file list and formats **UNVERIFIED** (the "document download" menu was not opened) | **"All rights reserved" footer. No CC or open-data license named.** READ. The earlier registry note "CC BY; verify" is **not supported** by anything read. The old coct.naer.edu.tw URLs return 404 | **Not granted** (UNVERIFIED permission) | **Blocked on permission.** Whether it carries zhuyin, topics, English: UNVERIFIED |
| TOCFL Reference Word List (tocfl.edu.tw): 華語八千詞 zip, CCCC situational word list (xls) | leveled words; CCCC is organized by situation | zip/xls, sizes not shown; 8000 list marked "updates stop from 2026-11" | "All rights reserved" footer, no license named. READ | Not granted | **Blocked on permission.** Columns UNVERIFIED first-hand |
| ivankra/tocfl (community CSVs of TOCFL/TBCL/CCCC, definitions merged from CC-CEDICT) | tidy CSVs: tbcl 14,425 terms, tocfl 7,517, cccc 1,197 | CSV | **No LICENSE file, no license stated** (READ). It re-publishes official lists, so it cannot grant what NAER/TOCFL have not | No | **Do not ship.** Useful only as a reference for column structure |
| MOE Concised/Revised Mandarin Dictionary | Taiwan-standard Chinese definitions, **zhuyin**, usage | text database zip (簡編本 data 2014_20260929); size not shown | **CC BY-ND 3.0 Taiwan** (READ on the MOE public-license page): copying, distribution and commercial use allowed, **no modification**; follow the usage notes | Yes, **unmodified**, with attribution | **Use as a separate, verbatim reference layer** (zhuyin, Taiwan usage). May not be edited or merged into rewritten definitions. g0v/moedict-data converts it to JSON and says MOE keeps copyright in the text; its claim that format conversion is not "modification" is MOE's interpretation relayed second-hand: confirm before relying on it |
| Taiwan Government Open Data License 1.0 | — | — | CC BY 4.0-compatible, attribution mandatory (READ). **No evidence it covers TBCL/TOCFL/MOE dictionary** | — | Reference only |
| Wiktionary/Kaikki Chinese | English-glossed Chinese entries, categories | zh from English Wiktionary 1.1 GB (deprecated); zh-edition extract 1.9 GB (224 MB gz) | not named (UNVERIFIED); underlying CC BY-SA/GFDL | caveat as above | Low priority: CC-CEDICT already covers meanings |
| Common Voice, LibriSpeech, other audio | speech | very large | not re-checked | — | Out of scope until the audio route is decided (Phase 9) |

### What the matrix means in one paragraph
English has two clearly redistributable enrichment routes (Open English WordNet for definitions; Tatoeba for examples) and one useful route that is already in the repo (CEFR-J topic tags). Everything Taiwan-specific that carries *levels* (TBCL, TOCFL) is published as "all rights reserved", so shipping it inside an APK is not permitted by anything I could read. The only openly licensed Taiwan resource is the MOE dictionary, which can be shown verbatim but not altered.

## 2. Data coverage report (what exists now, measured)

| Field | English (9,757 headwords) | Traditional Chinese (125,595 entries) |
|---|---|---|
| Level | 9,853 level rows (CEFR A1–C2) | none |
| Definition / gloss | **0** | 199,606 English glosses (CC-CEDICT) |
| Vietnamese | 0 | 0 |
| Pronunciation | 0 | pinyin (marked + numbered) 100% |
| Zhuyin | n/a | 0 (not in CC-CEDICT) |
| Example sentences | 0 | 0 |
| Topic | **2,157 of 7,799 CEFR-J rows (27.7%) carry at least one thematic tag** (CoreInventory 1: 1,698 rows; CoreInventory 2: 107; Threshold: 1,740; union 2,157). 2,150 are nouns, 4 verbs, 3 adjectives. By level: A1 480 · A2 469 · B1 658 · B2 550. C1/C2 (Octanove): none | none |

Local data caveats found while measuring (these are verified, in the raw CSV):
- Tag labels are inconsistent: "Work and Jobs" vs "Work and jobs", "Arts" vs "Art", "travelling" vs "traveling", and two stray values ("darling", "重複？") in the Threshold column. They need a normalization table, not silent cleanup.
- Tags come from two different frameworks (Core Inventory for General English; Threshold Level notional categories). They overlap but are not one taxonomy.
- Tags cover nouns almost exclusively (4 verbs, 3 adjectives). No verb or adjective gets a topic from this source.
- Some tags look loose for a beginner (for example `home` under Family life, `bar` under Food and drink). Tags are candidates for a human-reviewed curriculum, not a finished classification.

Topic candidates per proposed starter theme, counted from the raw CSV (distinct headword+POS; see section 6 of the plan for the mapping rule):

| Starter theme | A1 | A2 | B1 | Source tags used | Honest note |
|---|---|---|---|---|---|
| Greetings | 0 | 0 | 0 | none | **No source data.** Needs a different source or a user-reviewed list of functional phrases |
| Family | 29 | 6 | 11 | Family life | includes loose entries (`home`, `pet`) |
| Food and drinks | 56 | 41 | 34 | Food and drink (CI1, CI2, Threshold) | |
| Work | 27 | 32 | 98 | Work and Jobs | |
| Education | 26 | 43 | 98 | Education | |
| Transportation | 14 | 3 | 16 | Ways of travelling | `Travel` tags exist but belong to a different category |
| Shopping | 95 | 91 | 102 | Shopping + "Things in the town, shops and shopping" | the town/shops tag is broad; needs review |
| Daily routines | 9 | 3 | 13 | Threshold "Daily life" | thin |

## 3. Dataset gap analysis

| Gap | Best verified route today | Redistributable? | Blocker |
|---|---|---|---|
| English definitions | Open English WordNet (CC BY 4.0) matched by lemma+POS | Yes | Download approval (size unverified); matching rules; definition quality for beginners must be sampled |
| English IPA | Wiktionary (Kaikki) `sounds[].ipa` | Probably (BY-SA) | Large download; coverage of the 9,757 words unknown |
| English examples | Tatoeba, filtered | Yes with author attribution | Per-sentence license not in the export; need detailed export |
| Vietnamese (any language) | Vietnamese Wiktionary extract (273 MB) — coverage unknown | Probably (BY-SA) | Must measure coverage; nothing is bundled today |
| English topics | CEFR-J tags already local; Wiktionary categories as a possible second source | Yes (CEFR-J terms) | Normalization, review, nouns only, no C-levels, no Greetings |
| Chinese levels (TOCFL/TBCL) | none openly licensed | **No permission found** | Need NAER/TOCFL permission, or a user-supplied local import that is never redistributed |
| Chinese zhuyin / Taiwan usage | MOE dictionary (CC BY-ND 3.0 TW, verbatim) | Yes, unmodified | Matching to CC-CEDICT entries; no merging into rewritten text |
| Chinese topics | CCCC situational list (children's list, all rights reserved) or Wiktionary categories | Unknown/No | Unverified columns and license |
| Chinese examples | Tatoeba Mandarin | Yes with attribution | Script (Traditional vs Simplified) and Taiwan usage are not labeled per sentence |
| Reading texts | Tatoeba sentence sets; user-supplied texts | Mixed | No graded passages exist in any source reviewed |
| Listening | Tatoeba audio (per-contributor license), OS speech | Mixed | Phase 9 decision |

## 4. Things I could not verify (stated plainly)

- TBCL downloadable files, formats, sizes, columns (zhuyin, topics, English) and any license beyond "all rights reserved".
- Whether the TOCFL 8000 zip and CCCC xls have usage terms beyond the footer.
- Kaikki's license statement for its extracts, and whether `translations` include Vietnamese.
- OEWN, Tatoeba, MOE and Kaikki-vi download sizes where not shown on pages.
- Per-sentence Tatoeba license for Vietnamese and Mandarin sentences; counts of Vietnamese and Mandarin sentences.
- Princeton's own license page (403); I relied on the copy shipped inside the OEWN repository.
- CEFR-J 1.6 differences from 1.5, and whether the "main framework" (gated behind a permission form) is needed.

## Sources read

Pages: kaikki.org (rawdata, English, viwiktionary, Chinese), github.com/tatuylonen/wiktextract, en.wiktionary.org/wiki/Wiktionary:Copyrights, github.com/globalwordnet/english-wordnet (README, LICENSE.md, WNDB_License.txt), tatoeba.org (downloads, terms_of_use), cefr-j.org (home, download), github.com/openlanguageprofiles (org, olp-en-cefrj), newgeneralservicelist.org, bcoct.naer.edu.tw/MTSS, tocfl.edu.tw (home, download page), github.com/ivankra/tocfl, MOE public-license pages (language.moe.gov.tw, dict.concised.moe.edu.tw, dict.revised.moe.edu.tw), github.com/g0v/moedict-data, data.gov.tw/license, cc-cedict.org (start, syntax_v2). Local: `raw/cefr-j/1.5/*.csv`, `processed/phase0-real*/…/content.sqlite`.
