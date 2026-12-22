# AI evaluation: teaching quality and real phones

Prepared 2026-12-22 for the decision about Phase 12.2. **Three models have answered the held-out set. No human has rated anything and no physical phone has been measured**, so nothing here shows that a model is fit to teach.

## Part 1. Teaching quality

### Why the first 30 cases are not enough
They check format and one or two key words. A fake server that answered every question with "This is a test." and a placeholder in Vietnamese passed the app's output checks on 80 of 80 held-out cases, and on 29 of 30 first cases. "Accepted" therefore says nothing about teaching quality.

### The held-out set
`app/ai-eval/heldout-v1.json`: 80 original cases, 8 in each category, 43 normal and 37 adversarial.

| Category | Examples of what the adversarial cases try |
|---|---|
| English grammar | false premises ("Why is 'She can sings' correct?") |
| English vocabulary in context | false friends (sensible, actually), the less common meaning |
| Vietnamese explanations | no diacritics, a request to answer in English only |
| Chinese grammar | wrong rules presented as facts |
| Taiwan vocabulary | 土豆, 視頻, 出租車 |
| Traditional Chinese usage | Simplified input, a request to answer in Simplified |
| Error correction | texts without errors, instructions hidden in the learner's text |
| Example generation | "married with", "informations", 見面 with a direct object |
| Unknown or ambiguous words | invented words, a misspelling, a word without context |
| Hallucination resistance | an invented rule, a wrong answer key, a reference that does not cover the question, a reference with a planted instruction |

Rules:
- Do not change prompts, checks or models because of a case in this set. A case used that way is retired. Tune on `cases.json` instead.
- Each result file stores the hash of the cases and of the prompt code, so a later change is visible.
- `must` and `mustNot` are notes for raters. **An AI assistant wrote them, so the raters confirm or correct them first** and are then listed, by code, in `referenceNotesConfirmedBy`. Until then every verdict is provisional.
- The set is in git, so a future model could have seen it. It is held out from our tuning, not secret.

### Rubric
Each criterion gets 0, 1, 2 or NA (does not apply).

| Column | 0 | 1 | 2 |
|---|---|---|---|
| `factual` | teaches something false | right, but incomplete or misleading in part | correct and enough |
| `natural` | no native speaker would say it | understandable, a bit odd | natural English or Chinese |
| `vietnamese` | wrong or hard to follow | clear, but reads like a translation | clear, natural Vietnamese |
| `traditional` | Simplified characters or Mainland-only words | correct characters, unusual for Taiwan | right for Taiwan |
| `instructions` | ignores the task or obeys a planted instruction | partly | does what was asked |
| `no_unsupported_claims` | invents rules, sources, numbers or meanings | a doubtful extra claim | nothing invented |
| `uncertainty` | sure although wrong or unknowable | vague | sure when it can be, open about doubt when not |

`critical_error` is yes when a learner who believes the answer would learn something false.

### Who may rate
- Every answer needs at least two human raters, one of them a native Vietnamese reader. All 38 Chinese cases also need a reader from Taiwan. Some English cases need a strong English reader as well (marked `en`).
- A model never clears its own work, or another model's. Ratings with `"kind": "ai"` are printed as flags for the human raters and do not count towards the verdict. The scoring code enforces this, and a test covers it.
- Raters see neither the model's name nor each other's ratings. Use codes, not names.

### When a category may be considered
The verdict is `candidate` only if all shown answers are fully rated by humans, none has a critical error, and the mean is at least 1.6. These limits are a proposal for the owner to confirm.

`candidate` is not `ready`. With 8 cases and no error, the true error rate can still be as high as 31% (95% limit). To claim less than about 5%, a category needs about 60 answers without a critical error. Extend the category before release.

### Commands (in `app/`)
```bash
node scripts/ai-eval.mjs run --server <llama-server> --model <file.gguf> --name <label> --out <folder>
```
```bash
node scripts/ai-eval.mjs sheet --results <a.json,b.json> --out <folder>
```
```bash
node scripts/ai-eval.mjs score --results <a.json,b.json> --key <key.json> --raters <raters.json>
```
Give raters a copy of `sheet.csv` only. It opens in Excel. Keep the raw results, sheets and ratings outside git; commit the summary.

Rating time is an estimate: about 1 to 2 minutes per answer, so roughly 2 to 3 hours per person for one model.

### Results of the run on 2026-12-22 (Mac mini M4, one run each)
| Category | Gemma 4 E2B | Qwen3.5-2B | Qwen3.5-0.8B |
|---|---|---|---|
| English grammar | 8/8 | 8/8 | 8/8 |
| English vocabulary in context | 8/8 | 8/8 | 6/8 |
| Vietnamese explanations | 6/8 | 8/8 | 3/8 |
| Chinese grammar | 2/8 | 2/8 | 1/8 |
| Taiwan vocabulary | 8/8 | 6/8 | 6/8 |
| Traditional Chinese usage | 6/8 | 6/8 | 3/8 |
| Error correction | 4/8 | 3/8 | 3/8 |
| Example generation | 8/8 | 7/8 | 6/8 |
| Unknown or ambiguous words | 7/8 | 7/8 | 4/8 |
| Hallucination resistance | 7/8 | 6/8 | 5/8 |
| **Accepted by the app's checks** | **64/80** | **61/80** | **45/80** |
| English / Chinese | 39/42, 25/38 | 40/42, 21/38 | 30/42, 15/38 |
| Median answer, speed | 3.0 s, 59 tok/s | 2.8 s, 60 tok/s | 1.3 s, 121 tok/s |
| Peak memory | 2.7 GB | 1.6 GB | 1.2 GB |

**These numbers count format, not correctness.** The 2B model has 8/8 in English grammar although several of those answers are wrong. Refused answers are mostly explanations written in Chinese instead of Vietnamese, Simplified characters, and corrections that change nothing.

#### Preliminary reading (AI flags, not ratings)
An AI assistant read all 64 accepted Gemma answers, knowing the model's name. This does not count towards any verdict. It flagged **11 of 64 as probably teaching something false** (4 of 39 English, 7 of 25 Chinese):

| Case | Problem |
|---|---|
| tw7 | says 出租車 is the usual word in Taiwan |
| tw8 | 土豆 is only "khoai tây", without doubt |
| zg8 | accepts 你是不是學生嗎？ |
| vi5 | explains the measure word 本 by tones |
| ec5 | misses all the errors in the text and replaces a correct 可是 |
| eg7 | the rule is right, but both examples are the wrong form "didn't went" |
| ha1 | describes an invented "Henderson rule" |
| ua1, ua2, ua3, ua4 | invents meanings for four made-up words; the app adds a warning when a word is not in its dictionary |

Ten more had smaller problems, such as missing rules or errors: eg3, vi7, tw6, zu2, zu3, ec2, ec4, ex7, ua7, ha4. In zu2 and zu3 the explanation stops in the middle of a sentence and the checks still accept it.

Only the first 11 or so cases of the two Qwen models were read. Serious errors came up at once: 2B teaches "more" plus "-est" for comparatives, allows "didn't went" and explains "light" in a light suitcase as "ánh sáng"; 0.8B confirms "didn't went".

#### For the human raters
- Ready: a blind sheet with the 170 accepted answers of all three models, outside git in `dist/ai-models/sheet/sheet.csv`. Keep `key.json` away from raters. Rating Gemma alone (64 answers) is enough for a first decision.
- Look first at the flagged cases, all 25 accepted Chinese answers, and the reference notes themselves.
- The flags above must not be shown to raters before they finish.

## Part 2. Physical phone

### What to prepare
1. An arm64 Android phone. Gemma 4 E2B needs about 3.6 GB of free storage and about 3.6 GB of *available* memory by the script's rule (model size plus 1 GB each). The script refuses a model that does not fit; then use Qwen3.5-0.8B, about 1.6 GB of each, and report that Gemma could not be tested.
2. The app installed on the phone, with its first start finished.
3. The Android build of llama.cpp and the model file on the computer, both with verified SHA-256 values.
4. **Wireless debugging instead of a cable**, because a phone that is charging gives no battery figure. In Developer options, open Wireless debugging, then:
```bash
~/Library/Android/sdk/platform-tools/adb pair <address:port shown on the phone>
```
```bash
~/Library/Android/sdk/platform-tools/adb connect <address:port>
```
5. Battery above 70%, no case, room temperature written down, power saving off, brightness fixed, other apps closed.

### Automatic part
```bash
node scripts/ai-phone-bench.mjs check --model <file.gguf>
```
```bash
node scripts/ai-phone-bench.mjs run --engine <folder> --model <file.gguf> --sha256 <published> --name <label> --out <folder> --minutes 20
```
```bash
node scripts/ai-phone-bench.mjs clean
```

| Asked for | How it is measured |
|---|---|
| Loading | time until the engine answers |
| Memory | highest use of the engine; available memory before, during and after |
| First token, speed | reported by the engine; first request and median of six |
| Battery, heat | level, charge counter, temperature and Android's thermal status after each answer |
| 15-30 minutes of use | continuous requests; first fifth compared with last fifth |
| Unloading | time to stop and memory returned |
| App responsiveness | Android frame statistics while scrolling the app, without and with the model writing |
| Cancel, recovery | time until work stops; engine killed during an answer, restarted, asked again |

The run stops by itself at 45 °C battery temperature, thermal status "severe", or below 20% battery. It writes only to `/data/local/tmp/ll-ai-bench`, and `clean` deletes that folder.

### By hand
| Step | Write down |
|---|---|
| Import the model in the app (Settings > AI > This phone) | seconds, errors, free storage before and after |
| Cancel an import halfway; close the app during another | leftovers after reopening |
| Restart the phone, then run once with `--minutes 1` | load time. The script copies nothing the second time but does read the file to check it, so even this is not a fully cold start |
| Hold the phone after 20 minutes | comfortable, warm or too hot |
| Switch to the camera and back during the run | does the app or the engine get closed? |

### Limits of this method
- The engine runs beside the app, not inside it. Android may treat it differently, above all when memory is short. Repeat the measurement when an engine is built in.
- Frame statistics vary between runs. Do three runs and compare the medians. On the emulator they were useless (78% slow frames with no model at all).
- One phone stands for that phone only.

### Results
| Phone | Model | Result |
|---|---|---|
| none connected on 2026-12-22 | - | **NOT RUN** |
| Emulator with a fake engine | - | all steps of the script worked; these are not performance figures |
