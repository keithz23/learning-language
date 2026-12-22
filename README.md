# Offline Language Learning Hub

An **offline-first** language-learning app for **English** and **Traditional Mandarin (Taiwan)**, with explanations in Vietnamese. It runs entirely on the device: no backend, no accounts, no cloud, no telemetry, no paid APIs, and **no INTERNET permission**. Android first (Expo / React Native), macOS later.

> Status: Phase 11 is complete on the engineering side. **All learning content is still unreviewed draft (0 approved)**, so there is no release yet. Details: [`docs/STATUS.md`](docs/STATUS.md).

## Features

- **Offline dictionary** for English and Chinese: segmentation, variants, ranked results.
- **FSRS vocabulary review**, decks, study queues, and separate review scheduling for grammar.
- **Reading and immersion**: passages, tap-to-lookup, comprehension questions.
- **Listening, dictation, shadowing**: platform TTS; the microphone is only used when you tap Record.
- **Grammar and exercises**: 8 exercise types (multiple choice, fill in the blank, ordering, find the mistake, correct the sentence, matching, rewrite, build a sentence), a Mistake Notebook, and mastery levels.
- **Structured learning path**: Goal → Path → Level → Unit → Lesson → Activity → Assessment. A unit combines vocabulary, grammar, reading, listening, speaking, writing and an end-of-unit check.
- **Optional AI (experimental, off by default)**: a foundation for explanations from a model on your own computer. It needs a separate build with network permission; the normal app has none. See [`docs/AI.md`](docs/AI.md).
- **Daily plan**: deterministic, with a reason for every item; configurable minutes, per-language priority, pause, and target date.
- **Content pack management**: import, replace, safe removal, and automatic recovery from interrupted installs. User learning data is always kept.

## Repository layout

| Folder | Contents |
|---|---|
| `app/` | Expo SDK 56 / React Native 0.85 / TypeScript app (`src/app` screens, `src/lib` logic, `tests`) |
| `etl/` | Python 3.14 pipeline (standard library only): import, pack build and validation, review server |
| `data/schema/` | SQLite pack schemas and `user.sqlite` migrations |
| `curriculum/` | Project-authored drafts: starter lists, reading passages, grammar, units (`paths/`) |
| `taxonomy/`, `raw/`, `staging/`, `processed/` | Immutable source data, intermediate and processed output (large data is not committed) |
| `tests/` | Python tests |
| `docs/` | Status, decisions, data contract, sources, content review, device checklist |
| `dist/` | APKs and preview packs (ignored by git) |

## Data architecture

Content lives in **replaceable packs**, separate from the writable `user.sqlite`. A content update never overwrites user data.

| Pack | File | Role |
|---|---|---|
| dictionary | dictionary SQLite | words, senses, pronunciation |
| learning | SQLite | themed study lists |
| reading | `reading.sqlite` | passages and questions |
| audio | `audio.sqlite` | audio clips |
| grammar | `grammar.sqlite` | grammar concepts and exercises |
| curriculum | `curriculum.sqlite` | path structure; references other packs by id and copies no content |

Every pack has a `manifest.json` with size and sha256 checks. Production packs contain **approved content only**; preview packs are labelled UNREVIEWED and refused by the bundling gate. See [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md).

## Getting started

Requirements: macOS arm64, Node 22, Python 3.14, Android SDK and JDK 21 for builds.

```bash
cd app && npm install
```

Run the app tests and type check:

```bash
cd app && npm test && npx tsc --noEmit
```

Run the Python tests:

```bash
python3 -m unittest discover -s tests
```

Build a release APK (local build only, no EAS):

```bash
cd app/android && JAVA_HOME=~/Library/Java/JavaVirtualMachines/jbr-21.0.11/Contents/Home ./gradlew --offline assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Build the private preview APK, a separate app with unreviewed draft packs built in. Do not distribute it. First make the bundle, then run the command above with `assemblePreview`:

```bash
python3 -m etl.cli bundle --preview --out dist/preview-assets/preview-packs.zip <pack dir> <pack dir> …
```

The same zip can be imported in the normal app: Content packs > Import a pack.

## Working with content (ETL)

```bash
python3 -m etl.cli --help
python3 -m etl.cli units validate --dictionary <dictionary dir> --reading-pack <reading pack dir>
python3 -m etl.cli units build --preview --dictionary … --reading-pack … --grammar-pack … --store <tmp> --pack-id curriculum-draft-preview --pack-version <yyyymmdd>
python3 -m etl.cli grammar validate
```

Main command groups: `grammar`, `units` (curriculum), `reading`, `audio`, `review`. The review tool serves a local web page (`/reading`, `/audio`, `/grammar`, `/curriculum`) where a reviewer approves each facet. An approval is bound to a hash of the content, so editing a file afterwards voids it. **Nothing is approved automatically**; AI-assisted drafts stay pending until a named person approves them.

## Project rules

- Raw datasets are immutable; no bulk download without approval.
- No fabricated translations, levels, examples, pronunciation, character decomposition, stroke order, or exam provenance.
- Curated levels ("Foundation 1–3", "Starter (curated)") are never labelled as official CEFR, TOEIC, TOCFL or TBCL.
- No bundling of data without verified redistribution rights: TBCL, the TOCFL word lists and third-party copies of them (e.g. ivankra/tocfl) are excluded; MOE CC BY-ND text is used verbatim only.
- No personal data or large corpora in git. No LLM or Whisper weights in the default APK and no runtime LLM integration.
- No push, release or destructive action without authorization.

## Documentation

- [`docs/STATUS.md`](docs/STATUS.md): progress and verified evidence
- [`docs/PRIVACY.md`](docs/PRIVACY.md): what is stored, Android backup policy, future backup requirements
- [`docs/DECISIONS.md`](docs/DECISIONS.md), [`docs/BACKLOG.md`](docs/BACKLOG.md)
- [`docs/roadmap/updated-roadmap.md`](docs/roadmap/updated-roadmap.md): phase order
- [`docs/CURRICULUM.md`](docs/CURRICULUM.md): path, units, plan engine, pack management
- [`docs/GRAMMAR.md`](docs/GRAMMAR.md), [`docs/EXERCISES.md`](docs/EXERCISES.md), [`docs/PLAN_AND_MISTAKES.md`](docs/PLAN_AND_MISTAKES.md)
- [`docs/LISTENING.md`](docs/LISTENING.md), [`docs/DICTATION.md`](docs/DICTATION.md), [`docs/AUDIO_PACKS.md`](docs/AUDIO_PACKS.md)
- [`docs/CONTENT_REVIEW.md`](docs/CONTENT_REVIEW.md): reviewer process and checklists
- [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md), [`docs/SOURCES.json`](docs/SOURCES.json): data contract and sources
- [`docs/reviews/device-verification-checklist.md`](docs/reviews/device-verification-checklist.md): device checks (physical device and TalkBack not yet run)
- [`AGENTS.md`](AGENTS.md), [`MASTER_PROMPT.md`](MASTER_PROMPT.md): working rules and phase scope

## License

Not set yet. The content distribution license is the project owner's decision before any release.
