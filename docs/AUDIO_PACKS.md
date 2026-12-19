# Audio packs (Phase 9, format v1)

A separate pack kind, `audio.sqlite` + `manifest.json`, built by `etl/audio.py`, schema `data/schema/audio.sql`. **`reading.sqlite` v1 is unchanged**: every existing reading and learning pack keeps working, and an app without any audio pack behaves exactly as in Phase 8.

## Compatibility and migration
- Phase 8 reserved "audio references" in reading drafts but never wrote them to a pack. Phase 9 does **not** add a reading schema v2: audio lives in its own pack and points at reading passages by stable id (`stable_id("reading-passage", slug)`, i.e. `passage.id`) and sentence `ord`. Nothing to migrate; no reading pack needs rebuilding.
- `manifest.readingPack = {packId, minPackVersion}` names the reading pack the clips were built for. The builder can verify every clip's passage and sentence exist in a given reading pack (`--reading-pack`).
- User data: `user.sqlite` schema v8 (`008_listening.sql`) adds `listening_state`, `dictation_attempt`, `shadow_recording` (additive; `user.sqlite` is never overwritten by a content update).

## Contents of a clip
`passage_ref`, `sentence_ord` (NULL = whole passage), `locale` (**en-US, en-GB, zh-TW only**; zh-CN is never a stand-in), `format` (m4a/mp3/ogg/wav, content-sniffed), `duration_ms`, optional `start_ms/end_ms`, `sha256`, `bytes`, the blob, `origin` (`recorded` | `tts-generated`), `speaker/voice/engine`, `source`, `license`, `attribution`, `redistributable`, `review_status` (`approved` | `preview`), `reviewed_by/on`.

## Rules (builder and validator, and again in the app at install)
| | production pack | preview pack (`fixture=true`) |
|---|---|---|
| review | every clip `approved` by a named person with a date | `preview` (unreviewed) allowed |
| origin | `recorded` only | `tts-generated` allowed |
| redistributable pack | every clip redistributable | n/a |
| bundling | allowed once real | refused by the bundling gate (fixture); sideload only |

`sha256` is re-checked on every clip by the validator and again by the app when a clip is extracted for playback. A tampered database or blob is refused.

## Sentence-level sync only
The player uses one file per sentence. A whole-passage clip is stored but not used for sentence playback, because it has no verified sentence boundaries; none are invented, and there are no word timestamps.

## Review (extends `review-server`)
Drafts live in `curriculum/audio/<lang>/<slug>.json` with facets **audio** and **license**; both must be approved by a named reviewer. `/audio` in the review tool plays each clip next to its sentence. A file changed after it was registered is refused (hash re-checked). Machine-generated audio can never reach a production pack even if approved.

```
python3 -m etl.cli audio register --lang en --slug en-a-rainy-day --locale en-US --origin recorded --clips-dir <dir of 0.wav 1.wav …> --license … --attribution … --source …
python3 -m etl.cli audio validate|coverage
python3 -m etl.cli audio build --reading-pack <dir> [--preview]
python3 -m etl.cli audio check-pack --pack <dir> --reading-pack <dir> [--require-real]
```
**Status: no audio draft exists in `curriculum/`; nothing is approved.** `dist/phase9-audio-preview/` is a labelled PREVIEW pack (machine-generated with macOS voices Samantha / Meijia for the 20 unreviewed draft passages, 91 clips, not redistributable, for the test device only).
