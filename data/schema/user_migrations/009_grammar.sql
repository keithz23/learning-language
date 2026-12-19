-- user schema v8 -> v9: grammar, exercise attempts and the mistake notebook (Phase 10). Additive; no existing row is modified.
-- exercise_attempt is the ONE new per-answer history: grammar exercises and reading-comprehension questions. The mistake notebook is a
-- query over it plus the history that already exists (dictation_attempt, review_log), so no attempt is stored twice.
-- Grammar review scheduling lives in grammar_state/grammar_review_log, NOT in card/review_log: vocabulary FSRS cards and their semantics are untouched.
-- Content references are stable ids (concept id = stable_id("grammar-concept", key)); prompt and expected answers are snapshotted so history survives pack removal.
CREATE TABLE IF NOT EXISTS exercise_attempt(
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('grammar','reading')),
  source_id TEXT NOT NULL,
  exercise_key TEXT NOT NULL,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  concept_id TEXT,
  ex_type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  expected_json TEXT NOT NULL DEFAULT '[]',
  given TEXT NOT NULL DEFAULT '',
  correct INTEGER NOT NULL CHECK(correct IN (0,1)),
  graded TEXT NOT NULL CHECK(graded IN ('auto','self')),
  category TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  lexeme_ref TEXT,
  at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS exercise_attempt_by_key ON exercise_attempt(exercise_key, at_utc);
CREATE INDEX IF NOT EXISTS exercise_attempt_by_concept ON exercise_attempt(language_code, concept_id, at_utc);
CREATE INDEX IF NOT EXISTS exercise_attempt_by_lang ON exercise_attempt(language_code, at_utc);
CREATE TABLE IF NOT EXISTS grammar_state(
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  concept_id TEXT NOT NULL,
  concept_key TEXT NOT NULL,
  opened_at_utc TEXT,
  completed_at_utc TEXT,
  last_practiced_at_utc TEXT,
  due_at_utc TEXT,
  scheduler_version TEXT,
  state_json TEXT,
  reviews INTEGER NOT NULL DEFAULT 0 CHECK(reviews>=0),
  PRIMARY KEY(language_code, concept_id)
);
CREATE INDEX IF NOT EXISTS grammar_state_due ON grammar_state(language_code, due_at_utc);
CREATE TABLE IF NOT EXISTS grammar_review_log(
  id TEXT PRIMARY KEY,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  concept_id TEXT NOT NULL,
  reviewed_at_utc TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 4),
  correct INTEGER NOT NULL CHECK(correct>=0),
  total INTEGER NOT NULL CHECK(total>0),
  scheduler_version TEXT NOT NULL,
  previous_state_json TEXT,
  next_state_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS grammar_review_by_concept ON grammar_review_log(language_code, concept_id, reviewed_at_utc);
CREATE TABLE IF NOT EXISTS mistake_dismissed(
  mistake_key TEXT PRIMARY KEY,
  dismissed_at_utc TEXT NOT NULL
);
UPDATE schema_meta SET value = '9' WHERE key = 'schema_version';
