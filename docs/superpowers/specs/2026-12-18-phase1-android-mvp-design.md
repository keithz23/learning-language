# Phase 1 — Android offline MVP (design, approved 2026-12-18)

## Intent
A locally installable Android app that imports the compact device pack once, then looks up English and Traditional Chinese words fully offline, and saves words to a separate user database.

## Goals
- Import `phase0-real-device` (278,908,928 B) from device storage; verify; activate atomically.
- Two databases, never attached: `content.sqlite` (read-only, replaceable) and `user.sqlite` (created from `data/schema/user.sql`, never replaced by a content update).
- Lookups: English headword (case-insensitive via `lookup_key`), Chinese headword/Simplified form (`form.lookup_key`), numbered pinyin (`pronunciation_by_value`). Results show readings, glosses, level, source attribution.
- Save a word: stores `content_ref` (lexeme id) plus a display snapshot in `user.sqlite`.
- Runtime fully offline: no network code, accounts, analytics, EAS or paid APIs.
- Evidence on an emulator: import, lookups, airplane mode, interrupted import, persistence across restart, pack swap keeps saved words. Anything not run is reported NOT RUN.

## Non-goals
Prefix/gloss/toneless-pinyin search, Chinese segmentation, study scheduling (FSRS), audio, iOS/desktop, downloads, design-system work, Play Store packaging.

## Constraints
Expo SDK 56, TypeScript, Expo Router, `expo-sqlite`, `expo-file-system`, `expo-document-picker`; local Gradle build only. Device pack is untouched (no schema change). Runtime must not assume child rows are unique (device pack has no UNIQUE guards). Prefix queries, if ever added, use range not `LIKE`.

## Approaches considered
1. Bundle pack in the APK — rejected: ~270 MiB package, no update path, store limits.
2. **Import from storage (chosen)** — document picker for users, `adb push` for tests; copy to temp name in app-private storage, verify, rename, then write the active-pack pointer last.
3. Download — rejected: breaks local-only.

## Import contract
1. Copy chosen file to `packs/.tmp-<id>` (private storage); check free space first.
2. Check byte size against the manifest, header magic, `PRAGMA quick_check`, and required `schema_meta` keys (`pack_id`, `pack_version`, `profile = device`, `schema_version`).
3. SHA-256 on device is a spike: if too slow, the Phase 1 trust level is size + header + `quick_check` + schema_meta (documented limitation; full hash is checked at pack build time).
4. Rename into `packs/<packId>/<version>/content.sqlite`, then write `current.json` last. Any failure leaves the previous pack active; `.tmp-*` is swept at startup.

## Verification and workflow
Risk-based: full review only for import/activation code; other code by tests plus emulator evidence. No subagents by default. A debug-signed release APK is delivered if the build and emulator checks succeed.
