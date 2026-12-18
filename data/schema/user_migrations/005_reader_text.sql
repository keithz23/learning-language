-- user schema v4 -> v5: texts the user pastes into the Reader (stored only on this device).
CREATE TABLE IF NOT EXISTS reader_text(
  id TEXT PRIMARY KEY,
  language_code TEXT NOT NULL CHECK (language_code IN ('en','zh')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at_utc TEXT NOT NULL
);
UPDATE schema_meta SET value = '5' WHERE key = 'schema_version';
