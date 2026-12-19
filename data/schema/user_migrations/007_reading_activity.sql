-- user schema v6 -> v7: reading analytics. One row per completed comprehension quiz and per lookup/save/known action made while reading.
-- Additive; reading time lives in study_session (activity 'reading') and progress in reading_state, so nothing is stored twice.
CREATE TABLE IF NOT EXISTS quiz_result(
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  correct INTEGER NOT NULL CHECK(correct>=0),
  total INTEGER NOT NULL CHECK(total>0),
  taken_at_utc TEXT NOT NULL,
  CHECK(correct<=total)
);
CREATE INDEX IF NOT EXISTS quiz_result_by_lang ON quiz_result(language_code, taken_at_utc);
CREATE TABLE IF NOT EXISTS reading_event(
  id TEXT PRIMARY KEY,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  kind TEXT NOT NULL CHECK(kind IN ('lookup','save','known')),
  lexeme_ref TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('pack','text')),
  source_id TEXT NOT NULL,
  at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reading_event_by_lang ON reading_event(language_code, kind, at_utc);
UPDATE schema_meta SET value = '7' WHERE key = 'schema_version';
