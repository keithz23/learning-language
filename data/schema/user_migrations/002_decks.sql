-- user schema v1 -> v2: decks and personal notes. Additive; existing rows are never modified.
ALTER TABLE saved_word ADD COLUMN note TEXT;
CREATE TABLE deck(
  id TEXT PRIMARY KEY,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 1 AND 40),
  created_at_utc TEXT NOT NULL,
  UNIQUE(language_code, name)
);
CREATE TABLE deck_word(
  deck_id TEXT NOT NULL REFERENCES deck(id) ON DELETE CASCADE,
  saved_word_id TEXT NOT NULL REFERENCES saved_word(id) ON DELETE CASCADE,
  added_at_utc TEXT NOT NULL,
  PRIMARY KEY(deck_id, saved_word_id)
);
CREATE INDEX deck_word_by_word ON deck_word(saved_word_id);
UPDATE schema_meta SET value = '2' WHERE key = 'schema_version';
