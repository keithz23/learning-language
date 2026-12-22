# Privacy and backup policy

The app is offline-first and local-first. Learning data belongs to the owner and stays on the phone unless the owner moves it.

## What the app stores
| Data | Where | Leaves the phone? |
|---|---|---|
| Saved words, decks, notes, FSRS history, grammar and reading progress, mistakes, goals, settings | `user.sqlite` | no |
| AI answers and counters | `ai.sqlite` | no |
| Shadowing recordings | private files | no |
| Dictionary, lessons, audio packs, AI model files | private files | no; they can be installed again |

- The default and preview builds have no INTERNET permission. The separate AI network build sends the previewed text to one approved private address (`docs/AI.md`).
- No accounts, telemetry or cloud service.

## Android backup (since 2026-12-22)
**Cloud backup is off in every build type.** It was on before, because Expo turns it on by default.

| Android version | Setting | Effect |
|---|---|---|
| 11 and older | `allowBackup="false"` | no backup of any kind |
| 12 and newer | `allowBackup="false"` plus `data_extraction_rules.xml` | all app data is excluded from cloud backup |

- Source: `app/app.json` and `app/plugins/withNoCloudBackup.js`; guarded by `app/tests/backup.test.ts`.
- **Phone-to-phone transfer is not blocked.** On Android 12 and newer the system may still copy the data directly to a new phone when the owner starts a transfer. It is the only way to keep learning history until the app has its own export. It is not guaranteed to work on every phone, so it is not a backup.
- The change deletes nothing on the phone and changes no database. An update over an older build keeps all data.
- A copy that an older build already uploaded is outside the app's control. The owner can check and delete it in the Google account's backup settings.
- **Consequence:** if the phone is lost or the app is uninstalled, the learning history is gone. The feature below is the answer.

## Future requirement: backup controlled by the owner (not implemented)
Needed before a public release (roadmap phase 14).

| Requirement | Meaning |
|---|---|
| Manual export and import | started by the owner, to a file the owner chooses; no upload by the app |
| Optional password encryption | authenticated encryption with a key derived from the password; say clearly that a lost password cannot be recovered |
| Integrity verification | checksums checked before anything is changed |
| Backup versioning | format version and `user.sqlite` schema version in the file; older backups are migrated, newer ones refused with a reason |
| Safe restore | restore into a staging copy, check, then switch; the current data stays recoverable if any step fails |
| Conflict handling | the owner chooses replace or merge; merging uses stable ids and never drops reviews silently |
| Preserved data | FSRS history, saved words, decks, notes, grammar progress, reading progress, learning goals |

Take the copy with SQLite's backup or a checkpoint, never by copying the live file. To decide at design time: whether recordings are included, and how content packs that are missing after a restore are reported. AI model files and content packs are not part of a backup.
