-- user schema v9 -> v10: curriculum progress (Phase 11). Additive; no existing row is modified.
-- Curriculum CONTENT is referenced by stable id (unit/activity ids from the curriculum pack); nothing here duplicates vocabulary, grammar, reading or audio data.
-- Activity state is mostly DERIVED from existing history (grammar_state, reading_state, listening_state, dictation_attempt, saved words). This table records only
-- what has no other signal: the learner marking a guided task done (speaking/writing/vocabulary) or SKIPPING familiar material. Skipping is not mastery.
-- Goals, language priorities, minutes, pause flags and the target date live in the existing `setting` table.
-- Learning history survives removal of the curriculum pack: rows keep the unit key and activity kind as snapshots.
CREATE TABLE IF NOT EXISTS curriculum_activity_state(
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  activity_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  unit_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('vocab','grammar','reading','listening','dictation','speaking','writing')),
  state TEXT NOT NULL CHECK(state IN ('done','skipped')),
  note TEXT,
  at_utc TEXT NOT NULL,
  PRIMARY KEY(language_code, activity_id)
);
CREATE INDEX IF NOT EXISTS curriculum_activity_by_unit ON curriculum_activity_state(language_code, unit_id);
CREATE TABLE IF NOT EXISTS curriculum_assessment_attempt(
  id TEXT PRIMARY KEY,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  unit_id TEXT NOT NULL,
  unit_key TEXT NOT NULL,
  taken_at_utc TEXT NOT NULL,
  correct INTEGER NOT NULL CHECK(correct>=0),
  total INTEGER NOT NULL CHECK(total>0),
  pass_pct INTEGER NOT NULL CHECK(pass_pct BETWEEN 50 AND 100),
  passed INTEGER NOT NULL CHECK(passed IN (0,1)),
  weak_concepts_json TEXT NOT NULL DEFAULT '[]',
  CHECK(correct<=total)
);
CREATE INDEX IF NOT EXISTS curriculum_assessment_by_unit ON curriculum_assessment_attempt(language_code, unit_id, taken_at_utc);
UPDATE schema_meta SET value = '10' WHERE key = 'schema_version';
