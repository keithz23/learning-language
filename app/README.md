# Learning Language — Android app (Phase 1 MVP)

Offline-first dictionary for English and Traditional Chinese. No network permission, accounts, analytics or cloud services.

## What it does
- Imports the compact **device pack** (`manifest.json` + `content.sqlite`, ~266 MiB) once from device storage: copy to a temp name, size check, SHA-256, `quick_check`, `schema_meta` cross-check, atomic activation (`current.json` is written last). A failed or interrupted import leaves the previous pack active; temp files are swept at start-up.
- Two separate databases, never attached: `content.sqlite` (read-only by `PRAGMA query_only`) and `user.sqlite` (created from `../data/schema/user.sql`, never replaced by a content update).
- Exact lookups: English headword (case-insensitive), Traditional headword, Simplified/variant form, numbered pinyin (`ping2 guo3` or `ping2guo3`). Detail screen shows readings, glosses, level and source attribution. Save/remove words; saved words resolve through `content_redirect` like `etl/resolve.py`.

## Develop
```bash
cd app && npm install
npm run typecheck && npm test          # unit + real-pack lookup tests (real-pack tests skip if processed/ is absent)
npx expo prebuild --platform android   # generates android/ (git-ignored)
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```
`app.json` blocks every Android permission (including INTERNET) at the manifest level. The release APK is debug-signed (local install only).

## Test on an emulator
```bash
adb push ../processed/phase0-real-device/20261218/{manifest.json,content.sqlite} /sdcard/Download/pack/
adb install -r ../dist/learning-language-debugsigned.apk
# In the app: Import dictionary pack -> choose both files (storage root -> Download -> pack)
adb shell "am start -a android.intent.action.VIEW -d 'learninglanguage://q/%E8%98%8B%E6%9E%9C'"   # opens search pre-filled with 蘋果
```
