# Source license evidence (read 2026-12-19)

Purpose: record what was actually read about licensing and redistribution, so decisions do not rest on memory or on `SOURCES.json` guesses. Read-only page fetches; no dataset was downloaded. Statements are paraphrased; "UNVERIFIED" means no authoritative page statement was found. This is a record of readings, not legal advice. Re-read the page before relying on it; terms change.

## Restricted: do not bundle without verified redistribution rights

| Source | Page read | What it says | Consequence |
|---|---|---|---|
| TBCL, National Academy for Educational Research (NAER) | https://bcoct.naer.edu.tw/MTSS/ (HTTP 200). Data version shown: 20261130 | Footer: copyright National Academy for Educational Research, all rights reserved (©2026). No CC or open-data license named anywhere read. Content is a query interface; the "document download" menu was not opened, so file formats, columns and any separate terms are UNVERIFIED | **Not redistributable on the evidence read.** Do not bundle |
| TBCL old URLs | https://coct.naer.edu.tw/index.php?ID=41, /download/tech_report/, /TBCL/ | HTTP 404 (permanent) | `SOURCES.json` URL was stale; its "CC BY; verify exact release" note had no support |
| TOCFL Reference Word List page (華語八千詞 zip, CCCC xls, link to TBCL) | https://tocfl.edu.tw/tocfl/index.php/exam/download (HTTP 200) | Footer: © National Committee for the Test of Chinese as a Foreign Language, all rights reserved. 8000-word zip marked "updates stop from 2026-11". Columns and sizes UNVERIFIED first-hand | **Not redistributable on the evidence read.** Do not bundle |
| ivankra/tocfl (community CSVs) | https://github.com/ivankra/tocfl (HTTP 200) | No LICENSE file, no license stated. It republishes the official lists above | **Do not bundle.** A third party cannot grant rights the owner has not. Structure reference only |

Level mapping (TOCFL bands to CEFR) appeared only in the ivankra README and was not checked against TOCFL: treat as UNVERIFIED and never copy it into data.

## Permitted with conditions

| Source | Page read | What it says | Consequence |
|---|---|---|---|
| MOE Mandarin dictionaries (簡編本, 重編本) | https://language.moe.gov.tw/001/Upload/Files/site_content/M0001/respub/index.html and `.../dict_concised_download.html` (HTTP 200) | CC BY-ND 3.0 Taiwan: reproduction, distribution and commercial use allowed; **no modification**; usage notes must be followed. Concised data version 2014_20260929 offered as a text-database zip | May ship **verbatim** with attribution; never edit, merge into rewritten definitions or translate in place |
| g0v/moedict-data | https://github.com/g0v/moedict-data | JSON conversion; MOE keeps copyright in the text; converter releases only its own editorial work (CC0). Says format conversion is not "modification" per MOE's reading (second-hand) | Confirm that interpretation before relying on a converted copy |
| CC-CEDICT | https://cc-cedict.org/wiki/start, /wiki/syntax_v2 | CC BY-SA 4.0. Entry format has no zhuyin field | Already in the pack; share-alike and attribution apply |
| CEFR-J Wordlist | https://cefr-j.org/download.html | Free for research and commercial use with acknowledgment; copyright Tono Laboratory, TUFS; modification allowed if cited. Site offers v1.6 (2020-03); repo uses 1.5. Thematic columns (Coreinventory1/2, Threshold) apply to major nouns only. The "main framework" is behind a permission form (not read) | Already in the pack; cite; the topic columns are usable under the same terms |
| Octanove C1/C2 | https://github.com/openlanguageprofiles/olp-en-cefrj | README: CC BY-SA 4.0 for the C1/C2 profile; repo lists no LICENSE file | Already in the pack |
| Open English WordNet 2026 | https://github.com/globalwordnet/english-wordnet (README, LICENSE.md, WNDB_License.txt) | CC BY 4.0, derived from Princeton WordNet; attribute both; Princeton notice and no-endorsement clause apply. Princeton's own license page returned 403 | Candidate for English definitions; download needs approval |
| Tatoeba | https://tatoeba.org/en/downloads, /en/terms_of_use | Default CC BY 2.0 FR; some CC0; some Tanaka Corpus public domain; license is per sentence and not in the sentence export; audio license per contributor; attribution needs the author's name (detailed export) | Candidate for examples; per-author attribution; download needs approval |
| Taiwan Government Open Data License 1.0 | https://data.gov.tw/license | CC BY 4.0-compatible, attribution mandatory | No evidence it covers TBCL, TOCFL or the MOE dictionary |

## Unclear

| Source | Finding |
|---|---|
| Kaikki / Wiktextract extracts | No license stated on any kaikki page read (asks for citation of Ylonen, LREC 2022). Underlying Wiktionary text is CC BY-SA 4.0 and GFDL (https://en.wiktionary.org/wiki/Wiktionary:Copyrights, which marks itself outdated). English extract 2.9 GB gz (raw, all languages) / 3.2 GB (English, deprecated); Vietnamese-edition extract 273 MB (33 MB gz); Chinese-edition extract 1.9 GB (224 MB gz). Whether `translations` carry Vietnamese: UNVERIFIED |
| NGSL | The original domain now serves unrelated content; no legitimate page found. Do not use |

## Not verified at all (open items)
TBCL file list, formats, columns, and any separate download terms; TOCFL 8000/CCCC terms beyond the footer; kaikki extract license; OEWN, Tatoeba and MOE download sizes; per-sentence Tatoeba licenses for Mandarin and Vietnamese; CEFR-J 1.6 delta.
