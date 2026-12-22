# Optional AI layer (Phase 12.1)

The app is complete without AI. This layer lets a model explain or give examples on top of reviewed material. It is off by default, and nothing it produces becomes lesson content.

Phase 12.1 is the foundation only: no tutor, no conversation screen, no adaptive engine.

## How a request flows
```
screen -> retrieve (exact ids and headwords) -> assembleContext (allow-list, size limit) -> preview
       -> runTask: permission checks -> cache -> daily limit -> provider (timeout, cancel) -> validation -> labelled answer
```
| File in `app/src/lib/ai/` | Job |
|---|---|
| `types.ts`, `prefs.ts`, `urls.ts` | provider contract, settings (off by default), allowed addresses |
| `providers.ts` | disabled, mock, device, local server, cloud adapter |
| `knowledge.ts`, `context.ts` | deterministic lookup, minimal context, trust labels |
| `tasks.ts`, `schema.ts` | eight task contracts, strict output checks |
| `service.ts`, `store.ts` | the only entry point, limits, cache, counters |
| `models.ts`, `modelStore.ts` | model manifest rules, import, list, remove |
| `appDeps.ts` | connects the above to the installed packs |

A test (`tests/ai.test.ts`, last case) fails if this folder imports a learning-record writer or writes to any table other than `ai_answer`, `ai_usage` and `setting`.

## Providers
| Provider | Runs on | State in this phase |
|---|---|---|
| disabled | nowhere | default |
| mock | this phone, no model | works; fixed placeholder answers for tests |
| device | this phone | interface and model management work; **no engine is linked, so it cannot answer yet** |
| local-server | your computer (llama-server, Ollama, any OpenAI-compatible server) | works, only in the AI network build |
| cloud | an internet service | adapter tested with a fake server; no way to set it up in the app; no paid call was made |

- The chosen provider runs or the request fails with a reason. There is no fallback to another provider.
- A network provider needs all of: a build with network permission, phone-only mode off, and consent for that exact address. Changing the address withdraws consent. A paid provider also needs a confirmation for each request.
- Local-server addresses must be private (10/8, 172.16/12, 192.168/16, 127/8, localhost, `*.local`). Redirects are refused.
- Cloud API keys are a function argument held in memory. The settings writer only stores known fields, so a key cannot be saved.

## Two Android builds
| Build | Command (in `app/android`) | Application id | INTERNET |
|---|---|---|---|
| Default | `./gradlew assembleRelease` | `vn.local.learninglanguage` | no |
| AI network | `./gradlew assembleAiNetwork` | `vn.local.learninglanguage.ainet` | yes, with plain HTTP allowed |

They are separate apps with separate data. Defined by `app/plugins/withAiNetworkBuild.js`. Android cannot limit plain HTTP to an address range, so that limit is in `urls.ts`.

### Using a computer on your network
Ollama listens on the computer itself only, unless told otherwise. Making it reachable exposes it, without a password, to everyone on that network. Do this only at home:
```bash
OLLAMA_HOST=0.0.0.0 ollama serve
```
Then enter `http://<computer address>:11434` and the model name on the AI screen. Ollama itself was not installed or tested here; llama-server was.

## Context and privacy
- Each task has its own list of allowed learner fields (`NEEDS` in `context.ts`), read from `learnerContext.ts` v2. Vocabulary, examples, dictation, writing and roleplay get none. Grammar and wrong answers get at most 2 mistakes on the same concept. Practice suggestions get daily minutes, target date and up to 3 related mistakes.
- Never included: recordings, notes, deck names, review history, row ids, the other language.
- References carry a trust label: dictionary, reviewed, or unreviewed draft. Drafts are left out by default. Today every lesson is a draft, so only dictionary entries are used unless the learner allows drafts.
- References and learner text are sent as JSON data, separate from the instructions. This lowers the risk of injected instructions; it does not remove it. The model has no tools and cannot change anything, so the worst result is a bad answer.
- The preview shows the exact two strings that are sent.
- `ai.sqlite` holds answers (at most 200) and daily counters. Prompts are not stored, only a hash. "Clear AI answers" deletes all answers.

## Output checks
An answer is shown only if it is one JSON object of the exact shape and:
- explanations are in Vietnamese, study sentences are in the language studied;
- Chinese has no simplified-only character (2,453 characters derived from CC-CEDICT);
- references are ones that were supplied, and practice suggestions exist;
- `correct_answer` equals the answer key, and quotes are the learner's own words.

Mainland terms and words missing from the dictionary produce a visible warning. Nothing is repaired or retried automatically.

**These checks do not prove that an explanation is correct.** See the measurements.

## Limits and cost
Timeout 60 s, 6,000 characters of context, 600 output tokens, 50 requests a day by default. Identical requests are answered from the cache. Token counts are shown only if the runtime reports them. The app ships no prices: a cloud fee is "unknown" unless a price with source and date is supplied. A local model has no per-request API fee; it still costs battery, memory, storage and electricity.

## Models
The app never downloads a model. You pick a manifest and a `.gguf` file already on the phone. The import (native code in `app/modules/learning-files`) checks the licence (Apache-2.0 or MIT), size, GGUF header, SHA-256 and free space (about 1.1 GB must remain) and the phone's memory, copies once, writes the manifest last, and can be cancelled. An interrupted import is deleted on the next visit to the AI screen.

Create a manifest with `app/scripts/ai-model-manifest.mjs`. Models and manifests stay out of git and out of the APK.

### Candidates (checked 2026-12-22 on Hugging Face)
| Model | Licence | File used | Decision |
|---|---|---|---|
| Qwen3.5-0.8B | Apache-2.0 | unsloth Q4_K_M, 532,517,120 B | measured; too weak |
| Qwen3.5-2B | Apache-2.0 | unsloth Q4_K_M, 1,280,835,840 B | measured; too weak |
| Gemma 4 E2B (QAT) | Apache-2.0 | unsloth UD-Q4_K_XL, 2,620,370,976 B | measured; best of the three |
| Qwen3.5-4B | Apache-2.0 | not downloaded | not measured |
| Gemma 3 family | Gemma terms, gated | none | excluded by licence |
| TAIDE 12B | "other", gated | none | excluded by licence and size |

The GGUF files are conversions by unsloth, not by Qwen or Google. SHA-256 of each file matched the value its repository lists.

| Runtime | Licence | Notes |
|---|---|---|
| llama.cpp b13595 | MIT | used here; macOS and Android arm64 binaries; constrains output to a JSON schema |
| llama.rn 0.13.0 | MIT | React Native binding of llama.cpp; needs the New Architecture (this app has it); install script downloads native files; not installed |
| LiteRT-LM | Apache-2.0 | Google's successor to MediaPipe LLM Inference; Kotlin API; not measured |
| Ollama | MIT | desktop server; same API as the adapter; not installed |

## Measurements (2026-12-22)
**Method.** 30 short cases written for this project (`app/ai-eval/cases.json`: 16 English, 14 Chinese). They run through the app's own prompts, provider adapter and output checks with `app/scripts/ai-bench.mjs`, temperature 0, one run each. Raw results, including every wrong answer, are in `app/ai-eval/results/`.
- *Accepted*: the app would have shown the answer.
- *Key fact*: accepted, and a text pattern for one or two expected facts matched. This is a rough screen, not a grade.
- *Holdout*: 8 cases added after the prompt was last changed.

One run on 30 cases separates large differences only. A gap of two or three cases means nothing.

| Model, on a Mac mini M4 (16 GB, Metal) | Accepted | English | Chinese | Key fact | Holdout key fact |
|---|---|---|---|---|---|
| Qwen3.5-0.8B Q4_K_M | 16/30 | 12/16 | 4/14 | 6/30 | 2/8 |
| Qwen3.5-2B Q4_K_M | 20/30 | 14/16 | 6/14 | 10/30 | 1/8 |
| **Gemma 4 E2B QAT Q4** | **25/30** | 15/16 | 10/14 | **22/30** | **6/8** |

| Model and machine | File | Peak memory | Cold start | First token (median) | Speed (median) | Whole answer (median) | Work stops after cancel |
|---|---|---|---|---|---|---|---|
| Qwen3.5-0.8B, Mac M4 | 0.53 GB | 1.2 GB | 1.0 s | 0.08 s | 117 tok/s | 1.2 s | 0.5 s |
| Qwen3.5-2B, Mac M4 | 1.28 GB | 1.6 GB | 1.3 s | 0.20 s | 60 tok/s | 2.3 s | 0.5 s |
| Gemma 4 E2B, Mac M4 | 2.62 GB | 2.6 GB | 2.5 s | 0.10 s | 58 tok/s | 2.6 s | 0.5 s |
| Qwen3.5-0.8B, Android emulator (CPU, 4 threads) | 0.53 GB | 1.9 GB | not measured | 0.83 s | 23 tok/s | 5.1 s | 0.5 s |

"First token" is prompt processing time, and the server reuses the shared start of the prompt, so a first request is slower. Files had been read recently, so a cold start from a cold disk is slower too. Peak memory is the server process as reported by the system.

**What the emulator run shows:** llama.cpp runs these tasks natively on Android arm64. It says nothing about phone speed, because the emulator uses the Mac's processor. The same model also scored lower there (key fact 2/30 against 6/30); the cause was not investigated.

**Reading the answers.** All 25 accepted Gemma answers were read by the AI agent that built this, not by a teacher or native speaker. 10 of the 25 had a content problem that the automatic checks did not catch. Examples:
- It explained "an hour" by the letter rule and never mentioned the silent h.
- It called 兩 a measure word, and gave 隻魚 as an example (fish take 條).
- It missed 三個書 (should be 三本書) in a writing task.
- It invented a meaning for a made-up word in both languages. All three models did this 2 out of 2 times. The app now adds a fixed warning whenever the word is not in the dictionary.

Other findings:
- Grammar questions typed in Chinese were answered in Chinese, not Vietnamese, by all three models, and were refused. Later, in the held-out run, some Chinese grammar questions typed in Vietnamese were refused for the same reason.
- Naming the language inside each placeholder raised accepted answers on the first 22 cases (Gemma 15 to 19, 0.8B 8 to 13, 2B 15 to 16).
- No answer broke the JSON shape; the runtime enforces it. One was cut off by the length limit.

**Not measured:** any physical phone, MacBook Air M1, battery, heat, sustained use, Gemma or Qwen 2B on Android (the emulator has too little memory and storage), Ollama, LiteRT-LM, Qwen3.5-4B, any cloud model, a review by a Vietnamese or Taiwan reader.

**Held-out run (80 other cases):** Gemma 64/80 accepted, 2B 61/80, 0.8B 45/80. Gemma repeated its earlier result on these 30 cases (25/30, key fact 22/30). Per category and with the errors found: `docs/AI_EVALUATION.md`.

## Privacy and resource review (2026-12-22)
| Point | Finding |
|---|---|
| Default build | no INTERNET permission, so AI requests cannot leave the phone |
| Network build | sends only after consent for one private address; plain HTTP, readable by others on that network |
| What is sent | the previewed text; grammar and practice requests can include up to 3 past mistakes |
| Logs | no logging in the AI code or the native module |
| Stored | answers and counters in `ai.sqlite`; deleted with one button |
| Android backup | cloud backup is off since 2026-12-22 in every build type; policy and phone-to-phone transfer: `docs/PRIVACY.md` |
| Memory | Gemma 4 E2B used 2.6 GB on the Mac; not known on a phone |
| Storage | up to 2.6 GB for the model, about 1.1 GB kept free |
| Battery, heat | not measured |

## Recommendation for Phase 12.2
- **All three models are experimental; no production tutor and no default.** Gemma 4 E2B leads, but it teaches some things wrong, has not been run on a phone, and has not been rated by independent Vietnamese and Taiwan Mandarin reviewers. `docs/AI_EVALUATION.md` describes both tests; the scope proposal is `docs/roadmap/phase-12.2-scope.md`.
- **Runtime candidate: llama.cpp**, through llama.rn in a separate build on the phone, or llama-server or Ollama on a computer.
- **Start with example sentences, words in context and writing suggestions.** Grammar and answer explanations need approved lessons, and there are none.
