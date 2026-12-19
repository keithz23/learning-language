-- Curriculum pack schema v1 (Phase 11 slice A). Read-only at runtime. A SEPARATE pack kind (curriculum.sqlite): dictionary, learning, reading,
-- audio and grammar packs stay valid and unchanged. It holds STRUCTURE and a few authored activity prompts only; it never copies content owned by
-- another pack. Hierarchy: goal -> path -> level -> unit -> lesson -> activity, plus one assessment per unit.
-- References (all stable ids): grammar concept / exercise ids (grammar pack), passage ids (reading pack; listening and dictation use the same passage id,
-- audio clips are found by passage id in the audio pack), lexeme ids (dictionary pack).
-- Review: a production pack holds only 'approved' units (named reviewer and date). 'preview' (unreviewed, AI-assisted) is possible only in a fixture pack,
-- enforced by the builder, the validator and the app installer. Levels are project-curated labels, never CEFR/TOEIC/TOCFL/TBCL.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE cu_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE goal(
  id TEXT PRIMARY KEY, goal_key TEXT NOT NULL UNIQUE CHECK(length(goal_key)>2),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title TEXT NOT NULL CHECK(length(trim(title))>0), title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0), summary_vi TEXT NOT NULL CHECK(length(trim(summary_vi))>0)
);
CREATE TABLE path(
  id TEXT PRIMARY KEY, path_key TEXT NOT NULL UNIQUE CHECK(length(path_key)>2), goal_id TEXT NOT NULL REFERENCES goal(id),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title TEXT NOT NULL CHECK(length(trim(title))>0), title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0), summary_vi TEXT NOT NULL CHECK(length(trim(summary_vi))>0)
);
CREATE TABLE level(
  id TEXT PRIMARY KEY, level_key TEXT NOT NULL UNIQUE CHECK(length(level_key)>2), path_id TEXT NOT NULL REFERENCES path(id),
  title TEXT NOT NULL CHECK(length(trim(title))>0), title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0),
  level_scale TEXT NOT NULL CHECK(level_scale='curriculum-curated'),
  level_label TEXT NOT NULL CHECK(level_label IN ('Foundation 1','Foundation 2','Foundation 3')),
  order_no INTEGER NOT NULL
);
CREATE TABLE unit(
  id TEXT PRIMARY KEY, unit_key TEXT NOT NULL UNIQUE CHECK(length(unit_key)>2), slug TEXT NOT NULL UNIQUE,
  level_id TEXT NOT NULL REFERENCES level(id), language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title TEXT NOT NULL CHECK(length(trim(title))>0), title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0),
  order_no INTEGER NOT NULL, est_minutes INTEGER NOT NULL CHECK(est_minutes>=1),
  objectives_json TEXT NOT NULL, criteria_json TEXT NOT NULL, note_local TEXT,
  source TEXT NOT NULL CHECK(length(source)>0), license TEXT NOT NULL CHECK(length(license)>0), attribution TEXT NOT NULL CHECK(length(attribution)>0),
  generation_method TEXT NOT NULL CHECK(generation_method IN ('ai-assisted-original','human-original')),
  redistributable INTEGER NOT NULL CHECK(redistributable IN (0,1)),
  review_status TEXT NOT NULL CHECK(review_status IN ('approved','preview')),
  reviewed_by TEXT, reviewed_on TEXT,
  CHECK(review_status<>'approved' OR (length(coalesce(reviewed_by,''))>0 AND length(coalesce(reviewed_on,''))=10))
);
CREATE TABLE unit_prereq(unit_id TEXT NOT NULL REFERENCES unit(id), requires_id TEXT NOT NULL REFERENCES unit(id), PRIMARY KEY(unit_id, requires_id), CHECK(unit_id<>requires_id));
CREATE TABLE lesson(
  id TEXT PRIMARY KEY, unit_id TEXT NOT NULL REFERENCES unit(id), lesson_key TEXT NOT NULL CHECK(length(lesson_key)>0),
  title TEXT NOT NULL CHECK(length(trim(title))>0), title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0), ord INTEGER NOT NULL,
  UNIQUE(unit_id, lesson_key), UNIQUE(unit_id, ord)
);
CREATE TABLE activity(
  id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL REFERENCES lesson(id), act_key TEXT NOT NULL CHECK(length(act_key)>0), ord INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('vocab','grammar','reading','listening','dictation','speaking','writing')),
  title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0), est_minutes INTEGER NOT NULL CHECK(est_minutes>=1),
  ref_id TEXT,                           -- grammar: concept id; reading/listening/dictation: passage id; vocab/speaking/writing: NULL
  payload_json TEXT NOT NULL DEFAULT '{}', -- speaking/writing: prompt, promptVi, checklistVi, modelExamples
  UNIQUE(lesson_id, act_key), UNIQUE(lesson_id, ord),
  CHECK((kind IN ('grammar','reading','listening','dictation') AND ref_id IS NOT NULL) OR (kind IN ('vocab','speaking','writing') AND ref_id IS NULL))
);
CREATE TABLE activity_word(activity_id TEXT NOT NULL REFERENCES activity(id), ord INTEGER NOT NULL, surface TEXT NOT NULL CHECK(length(trim(surface))>0),
  lexeme_ref TEXT NOT NULL CHECK(length(lexeme_ref)>0), PRIMARY KEY(activity_id, ord));
CREATE TABLE assessment(unit_id TEXT PRIMARY KEY REFERENCES unit(id), pass_pct INTEGER NOT NULL CHECK(pass_pct BETWEEN 50 AND 100));
CREATE TABLE assessment_item(
  unit_id TEXT NOT NULL REFERENCES assessment(unit_id), ord INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('exercise','self-check')),
  exercise_id TEXT, concept_id TEXT, prompt_vi TEXT,
  PRIMARY KEY(unit_id, ord),
  CHECK((kind='exercise' AND exercise_id IS NOT NULL AND concept_id IS NOT NULL) OR (kind='self-check' AND exercise_id IS NULL AND length(coalesce(prompt_vi,''))>0))
);
CREATE INDEX unit_by_level ON unit(level_id, order_no);
COMMIT;
