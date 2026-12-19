-- user schema v7 -> v8: listening, dictation and shadowing (Phase 9). Additive; no existing row is modified.
-- Listening/dictation/shadowing time lives in study_session (activity 'listening' | 'dictation' | 'shadowing'); word lookups made while
-- listening reuse reading_event. Recordings are files on this device only: shadow_recording holds the file name and metadata, never audio.
CREATE TABLE IF NOT EXISTS listening_state(
  source_kind TEXT NOT NULL CHECK(source_kind IN ('pack','text')),
  source_id TEXT NOT NULL,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),
  total INTEGER NOT NULL DEFAULT 0 CHECK(total>=0),
  completed_at_utc TEXT,
  last_played_at_utc TEXT,
  seconds_listened INTEGER NOT NULL DEFAULT 0 CHECK(seconds_listened>=0),
  plays INTEGER NOT NULL DEFAULT 0 CHECK(plays>=0),
  PRIMARY KEY(source_kind, source_id)
);
CREATE INDEX IF NOT EXISTS listening_state_by_lang ON listening_state(language_code, last_played_at_utc);
CREATE TABLE IF NOT EXISTS dictation_attempt(
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('pack','text')),
  source_id TEXT NOT NULL,
  sentence_ord INTEGER NOT NULL CHECK(sentence_ord>=0),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  expected TEXT NOT NULL,
  answer TEXT NOT NULL,
  accuracy_pct INTEGER NOT NULL CHECK(accuracy_pct BETWEEN 0 AND 100),
  missing_json TEXT NOT NULL DEFAULT '[]',
  wrong_json TEXT NOT NULL DEFAULT '[]',
  extra_json TEXT NOT NULL DEFAULT '[]',
  attempt_no INTEGER NOT NULL DEFAULT 1 CHECK(attempt_no>=1),
  at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS dictation_by_lang ON dictation_attempt(language_code, at_utc);
CREATE INDEX IF NOT EXISTS dictation_by_sentence ON dictation_attempt(source_kind, source_id, sentence_ord);
CREATE TABLE IF NOT EXISTS shadow_recording(
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('pack','text')),
  source_id TEXT NOT NULL,
  sentence_ord INTEGER NOT NULL CHECK(sentence_ord>=0),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  file_name TEXT NOT NULL,
  duration_ms INTEGER NOT NULL CHECK(duration_ms>=0),
  created_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shadow_by_sentence ON shadow_recording(source_kind, source_id, sentence_ord);
UPDATE schema_meta SET value = '8' WHERE key = 'schema_version';
