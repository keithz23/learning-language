-- Candidate v0.1 user schema; never replace when updating content.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE IF NOT EXISTS schema_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO schema_meta VALUES('schema_version','1');
CREATE TABLE IF NOT EXISTS saved_word(
  id TEXT PRIMARY KEY, content_ref TEXT NOT NULL, language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  snapshot_json TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('new','learning','known')),
  created_at_utc TEXT NOT NULL, UNIQUE(language_code,content_ref)
);
CREATE TABLE IF NOT EXISTS card(
  id TEXT PRIMARY KEY, saved_word_id TEXT REFERENCES saved_word(id), language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  content_ref TEXT, front TEXT NOT NULL, back TEXT NOT NULL, due_at_utc TEXT NOT NULL,
  scheduler_version TEXT NOT NULL, state_json TEXT NOT NULL, created_at_utc TEXT NOT NULL,
  suspended INTEGER NOT NULL DEFAULT 0 CHECK(suspended IN (0,1))
);
CREATE INDEX IF NOT EXISTS card_due ON card(language_code,suspended,due_at_utc);
CREATE TABLE IF NOT EXISTS review_log(
  id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES card(id),
  reviewed_at_utc TEXT NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 4),
  scheduler_version TEXT NOT NULL, previous_state_json TEXT NOT NULL, next_state_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_by_card ON review_log(card_id,reviewed_at_utc);
CREATE TABLE IF NOT EXISTS study_session(
  id TEXT PRIMARY KEY, language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  activity TEXT NOT NULL, started_at_utc TEXT NOT NULL, duration_seconds INTEGER CHECK(duration_seconds>=0)
);
CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY, value TEXT NOT NULL);
COMMIT;
