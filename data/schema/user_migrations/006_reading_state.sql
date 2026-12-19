-- user schema v5 -> v6: reading progress, bookmarks and last-read time for pack passages and imported texts.
-- Additive: no existing row is modified. source_id is the stable passage id (independent of the pack version) or reader_text.id.
CREATE TABLE IF NOT EXISTS reading_state(
  source_kind TEXT NOT NULL CHECK(source_kind IN ('pack','text')),
  source_id TEXT NOT NULL,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  total INTEGER NOT NULL DEFAULT 0 CHECK(total>=0),
  bookmarked INTEGER NOT NULL DEFAULT 0 CHECK(bookmarked IN (0,1)),
  completed_at_utc TEXT,
  last_read_at_utc TEXT,
  seconds_read INTEGER NOT NULL DEFAULT 0 CHECK(seconds_read>=0),
  PRIMARY KEY(source_kind, source_id)
);
CREATE INDEX IF NOT EXISTS reading_state_by_lang ON reading_state(language_code, last_read_at_utc);
UPDATE schema_meta SET value = '6' WHERE key = 'schema_version';
