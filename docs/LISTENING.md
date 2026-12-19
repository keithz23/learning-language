# Listening, dictation and shadowing: audio provider, limits, privacy (Phase 9)

## One audio engine
`app/modules/learning-audio` is a local Expo (Kotlin) module, no new dependency: Android `TextToSpeech` (speak and synthesize), `MediaPlayer` for local files, `MediaRecorder` for recording. The JS side (`src/lib/audio/`) has one `SentencePlayer` with two sources (TTS or a file clip), so there are never two competing engines. The module lives in `app/modules/` and is autolinked; `app/android` stays generated.

## Voices (honest about what is known)
- English: en-US first, then en-GB, then any other English voice labelled "not en-US/en-GB". Traditional Chinese: **zh-TW only**; zh-CN, zh-HK, Hans and Cantonese voices are never substituted, and if none is installed the screen says so and how to install one (Android Settings > System > Languages > Text-to-speech output).
- "Works offline" is shown only when the platform reports the voice as installed and not network-dependent. The app never infers it. The status can change after the engine finishes initialising: Settings has **Check again** and **Test voice**.
- TTS limits: no reliable per-word timing (so none is shown); pause = stop and resume re-speaks the sentence from its start; a speed change restarts the spoken sentence; quality and voices depend on the phone's engine.

## Privacy and the microphone
- `RECORD_AUDIO` is declared by the module; **no INTERNET permission** exists in the APK. The microphone permission is requested only when the learner presses *Record yourself*; denying it leaves everything else working and the screen explains how to allow it later. Recording stops by itself if the app goes to the background (what was said is kept as a take); a red "RECORDING" indicator and a live region announce it.
- Recordings are files in the app's private document folder (`recordings/`) with a row in `shadow_recording`. Never uploaded. Delete one, all, or delete the text they belong to; orphan files are removed.
- **No pronunciation score and no accuracy claim** exists anywhere: the learner compares by ear.

## Data
Progress is per item and per language (`listening_state`), time goes to the existing `study_session` (activity `listening|dictation|shadowing`), dictation attempts to `dictation_attempt`. Home shows a Listening card (finished, time, dictation accuracy, most-missed words, shadowing); the Read tab's Listen mode shows a summary.

## Phase 12 (hybrid AI) compatibility
No LLM runs. Dictation results are structured (`missing`, `wrong[{expected,answer}]`, `extra`, `focusWords`, `notes`, `attemptNo`, accuracy) and stored, so a future tutor can explain mistakes from the same records. The core works without AI.
