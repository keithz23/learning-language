-- Grammar pack schema v1 (Phase 10 slice A). Read-only at runtime. A SEPARATE pack kind (grammar.sqlite): reading.sqlite v1, audio.sqlite v1,
-- learning packs and dictionary packs stay valid and unchanged. A grammar concept has a stable id (stable_id("grammar-concept", concept_key)),
-- prerequisites, curated level, Vietnamese explanation, usage rules, positive and negative examples, common mistakes, exceptions, exercises,
-- related vocabulary (by stable lexeme id) and related reading passages (by stable passage id). Dictionary facts stay in content.sqlite and
-- passage text stays in reading.sqlite.
-- Review: a production pack holds only 'approved' concepts (named reviewer and date). 'preview' (unreviewed, AI-assisted draft) is possible only
-- when the pack is a fixture, enforced by the builder, the validator and the app installer. Levels are project-curated labels, never CEFR/TOEIC/TOCFL/TBCL.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE gr_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE concept(
  id TEXT PRIMARY KEY,
  concept_key TEXT NOT NULL UNIQUE CHECK(length(concept_key)>2),
  slug TEXT NOT NULL UNIQUE CHECK(length(slug)>0),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title TEXT NOT NULL CHECK(length(trim(title))>0),
  title_vi TEXT NOT NULL CHECK(length(trim(title_vi))>0),
  level_scale TEXT NOT NULL CHECK(level_scale='grammar-curated'),
  level_label TEXT NOT NULL CHECK(level_label IN ('Foundation 1','Foundation 2','Foundation 3')),
  curation_label TEXT NOT NULL CHECK(length(curation_label)>0),
  order_no INTEGER NOT NULL DEFAULT 0,
  summary_vi TEXT NOT NULL CHECK(length(trim(summary_vi))>0),
  pattern TEXT NOT NULL CHECK(length(trim(pattern))>0),
  context_text TEXT NOT NULL CHECK(length(trim(context_text))>0),
  context_vi TEXT NOT NULL CHECK(length(trim(context_vi))>0),
  objectives_json TEXT NOT NULL, rules_json TEXT NOT NULL, exceptions_json TEXT NOT NULL DEFAULT '[]',
  note_local TEXT,                       -- zh: Taiwan-oriented usage note; en: optional
  est_minutes INTEGER NOT NULL CHECK(est_minutes>=1),
  source TEXT NOT NULL CHECK(length(source)>0), license TEXT NOT NULL CHECK(length(license)>0), attribution TEXT NOT NULL CHECK(length(attribution)>0),
  generation_method TEXT NOT NULL CHECK(generation_method IN ('ai-assisted-original','human-original')),
  redistributable INTEGER NOT NULL CHECK(redistributable IN (0,1)),
  review_status TEXT NOT NULL CHECK(review_status IN ('approved','preview')),
  reviewed_by TEXT, reviewed_on TEXT,
  CHECK(review_status<>'approved' OR (length(coalesce(reviewed_by,''))>0 AND length(coalesce(reviewed_on,''))=10))
);
CREATE TABLE prerequisite(
  concept_id TEXT NOT NULL REFERENCES concept(id), requires_id TEXT NOT NULL REFERENCES concept(id),
  PRIMARY KEY(concept_id, requires_id), CHECK(concept_id<>requires_id)
);
CREATE TABLE example(
  concept_id TEXT NOT NULL REFERENCES concept(id), ord INTEGER NOT NULL CHECK(ord>=0),
  text TEXT NOT NULL CHECK(length(trim(text))>0), vi TEXT NOT NULL CHECK(length(trim(vi))>0),
  polarity TEXT NOT NULL CHECK(polarity IN ('positive','negative')),   -- negative = an INCORRECT form shown on purpose, always labelled in the app
  note_vi TEXT,
  PRIMARY KEY(concept_id, ord)
);
CREATE TABLE mistake(
  concept_id TEXT NOT NULL REFERENCES concept(id), ord INTEGER NOT NULL CHECK(ord>=0),
  wrong TEXT NOT NULL CHECK(length(trim(wrong))>0), right TEXT NOT NULL CHECK(length(trim(right))>0),
  why_vi TEXT NOT NULL CHECK(length(trim(why_vi))>0), tag TEXT NOT NULL CHECK(length(tag)>0),
  PRIMARY KEY(concept_id, ord)
);
-- data_json holds the type-specific body; shapes are validated by etl/grammar.py and re-checked by the app engine (docs/EXERCISES.md).
CREATE TABLE exercise(
  id TEXT PRIMARY KEY,
  concept_id TEXT NOT NULL REFERENCES concept(id), ord INTEGER NOT NULL CHECK(ord>=0),
  ex_key TEXT NOT NULL CHECK(length(ex_key)>0),
  type TEXT NOT NULL CHECK(type IN ('mcq','fill','order','error-id','error-fix','match','transform','construct')),
  stage TEXT NOT NULL CHECK(stage IN ('guided','recall','application')),
  prompt TEXT NOT NULL CHECK(length(trim(prompt))>0), prompt_vi TEXT,
  data_json TEXT NOT NULL, explanation_vi TEXT NOT NULL CHECK(length(trim(explanation_vi))>0),
  self_assess INTEGER NOT NULL CHECK(self_assess IN (0,1)),
  UNIQUE(concept_id, ord), UNIQUE(concept_id, ex_key)
);
CREATE TABLE concept_vocab(
  concept_id TEXT NOT NULL REFERENCES concept(id), ord INTEGER NOT NULL CHECK(ord>=0),
  surface TEXT NOT NULL CHECK(length(surface)>0), lexeme_ref TEXT NOT NULL CHECK(length(lexeme_ref)>0),
  PRIMARY KEY(concept_id, ord)
);
CREATE TABLE concept_passage(
  concept_id TEXT NOT NULL REFERENCES concept(id), passage_ref TEXT NOT NULL CHECK(length(passage_ref)>0),
  PRIMARY KEY(concept_id, passage_ref)
);
CREATE INDEX concept_by_lang ON concept(language_code, order_no);
CREATE INDEX exercise_by_concept ON exercise(concept_id, ord);
CREATE INDEX concept_vocab_by_lexeme ON concept_vocab(lexeme_ref);
COMMIT;
