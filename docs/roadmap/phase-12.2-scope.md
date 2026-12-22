# Phase 12.2 scope proposal: first AI Tutor release

Proposal, 2026-12-22. Not approved, not started.

## What it does
One "Explain with AI" sheet, opened from a place the learner already is. No chat, no tutor persona, no pronunciation advice, no scores.

| # | Feature | Opened from | Verified part (from the app) | Generated part | Can it ship now? |
|---|---|---|---|---|---|
| 1 | Example sentences for a word | word page | dictionary entry | sentences and translations | after evaluation |
| 2 | Word in context | word page, reader | dictionary entry, the sentence | which meaning fits, in Vietnamese | after evaluation; needs a word that is in the dictionary |
| 3 | Writing suggestions | unit writing task | the learner's own text, quoted exactly | corrections and reasons | after evaluation |
| 4 | Why my answer was wrong | exercise result, mistake notebook | answer key and the reviewed explanation | rewording for this mistake | **blocked**: explanations are drafts |
| 5 | Grammar explanation | grammar lesson | the approved lesson | rewording, extra examples | **blocked**: 0 of 30 grammar lessons approved |

Build in that order. 4 and 5 stay switched off in code until the item they rely on is approved. If no approved item is found, the app says so and does not ask the model.

## Rules for every answer
1. **Two separate blocks.** "From your dictionary / From the lesson" shows the stored text itself, copied by the app and never by the model. "Written by AI, not checked" shows the generated part, with a different background and a text label (not colour alone). A wrong answer key or a missing reference is visible to the learner because the first block is always the original.
2. **Unknown words.** If the dictionary has no entry, features 1 and 2 are not offered. This removes the case all three models failed.
3. **Saving needs a tap on each item.** "Save this sentence" stores a copy in a new table with source `ai`, model, date and the reference id. It is shown with the AI label forever, can be deleted in bulk, and is never exported into a content pack.
4. **No writes to learning records.** FSRS, mastery, assessment results, mistakes and goals have no code path from the AI folder. The existing test stays and is extended to the new screens. A saved AI sentence never becomes a flashcard by itself.
5. **Report button.** "This looks wrong" stores the answer on the phone for the owner to review. Nothing is sent.
6. **Off by default.** Default build without INTERNET. Cloud stays off and has no settings screen in this phase.

## Model
**No production default is chosen.** The model is a setting with no preselected value.
| | Gemma 4 E2B | Qwen3.5-2B | Qwen3.5-0.8B |
|---|---|---|---|
| First 30 cases, key fact | 22 | 10 | 6 |
| Peak memory on the Mac | 2.6 GB | 1.6 GB | 1.2 GB |
| Held-out set, human ratings | missing | missing | missing |
| Physical phone | missing | missing | missing |

Gemma 4 E2B is the leading candidate on the evidence so far. It becomes the default only if it passes on a real phone and in the human evaluation. If the phone cannot hold it, the alternative is Gemma on the learner's own computer, not a weaker model on the phone.

Proposed limits for a phone, to be confirmed: first words within 3 s, at least 8 tokens per second after 15 minutes, less than 10% battery in 20 minutes, below 43 °C, no visible stutter in the app.

## Order of work
| Step | Done when |
|---|---|
| A. Evidence | phone measured; two human raters per answer; owner confirms the limits |
| B. Engine in a separate build | llama.rn answers inside the app, unloads after 60 s idle and on low memory; default APK unchanged |
| C. Answer sheet with two blocks, features 1 to 3 | each only for the categories that became `candidate` |
| D. Saving with acceptance, report button | additive migration; tests for rule 4 |
| E. Features 4 and 5 | at least one approved lesson exists |

Step A decides whether B to E start at all. If no category passes, the honest result is to keep AI off and spend the time on reviewed content.

## Not in this phase
Conversation, roleplay, practice suggestions, adaptive planning, placement, pronunciation feedback, cloud setup, downloading models from inside the app.
