---
name: language-sqlite-packs
description: "Design SQLite schema and migrations, build and validate offline language packs, preserve user progress and handle imports safely. Use for SQLite, pack import, storage or sync tasks."
---

# language-sqlite-packs

Read docs/DATA_CONTRACT.md and both data/schema/*.sql files. Be the sole owner of persistence schemas and pack lifecycle; use ETL outputs without redefining normalization. Coordinate runtime platform details with Expo guidance. Keep validated content database separate from writable user database; no cross-database FK assumptions. Use parameterized queries, transactions, explicit schema versions and migrations. Validate source manifest, stable refs and redirects; prevent arbitrary path traversal, archive bombs and SQL execution. Check file hashes and sizes, schema compatibility, integrity and FK checks before atomic activation. Preserve previous pack, snapshots, and user progress; handle missing IDs without deleting cards. Test update, rollback, invalid pack, duplicate import, and user backup with consistent DB snapshots. Avoid installing large media inside the APK; use manual pack import first.
