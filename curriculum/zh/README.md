# Traditional Chinese (Taiwan) curriculum: path, not content

Status (2026-12-19): **no Chinese lessons exist and none are approved.** The app keeps dictionary browsing (CC-CEDICT: 125,595 entries, English glosses, pinyin; no level data) and the "learn words from my text" flow. This folder only fixes the rules for how beginner lessons may be added later.

## What is not allowed
- Bundling TBCL, TOCFL word lists, the CCCC list or ivankra/tocfl (restricted or unlicensed; see `docs/evidence/`). A user-supplied copy may only become a non-redistributable pack (`redistributable: false`) kept out of git and out of the shared APK.
- Showing or implying TOCFL, TBCL, HSK or any official level. Curated levels use the scale `starter-curated` and the label "Starter (curated)".
- Ordering lessons by character rarity, stroke count or "shortest first" (tried on the real pack in Phase 7: it surfaces rare characters such as 䰾 丷 蚆). Order comes from a person's curriculum design.
- Editing MOE (CC BY-ND) text; it can be shown verbatim only.
- Unreviewed or generated content in a shipped pack. Only evidence classes `source`, `mapped`, `reviewed` ship.

## How lessons can be added (same machinery as English)
1. A reviewer designs a beginner syllabus (themes, order, selection criteria written down in the file header), choosing words from sources whose license permits it (CC-CEDICT headwords for the words themselves; Tatoeba sentences, per-sentence CC BY 2.0 FR with author attribution, would need a separate download approval).
2. Candidates are listed in `curriculum/zh/<theme>.csv` with the same columns and rules as `curriculum/en/` (`lexeme_key` is the zh identity key `zh|traditional|simplified|pinyin-numbered`; `cefr` is replaced by a `stage` such as `starter-1`). Decisions are `pending` until a named person sets `keep`/`drop`/`unsure` with a date.
3. `etl/review.py` serves the review tool (add `zh` to `LANGS` and a zh validator when the format is fixed); `etl.curriculum.to_spec`-style generation emits only `keep` rows to a learning pack with `evidence: reviewed`.
4. The pack ships only if every source in it is redistributable; otherwise it stays a manual-import pack.

Blocker: a qualified Traditional Chinese reviewer and a legally clear source for the syllabus. Neither exists yet.
