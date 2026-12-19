-- Learning pack schema v1 (Phase 6.2 slice B). Read-only at runtime. Separate file from content.sqlite.
-- Holds curated learning structure only (topics, lessons). Dictionary facts stay in content.sqlite;
-- rows here reference lexemes/senses/sentences by stable id (lexeme_ref, sense_ref, sentence_ref).
-- Evidence classes: source | mapped | reviewed | inferred. 'generated' is not allowed at all.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE lp_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE source_release(
  id TEXT PRIMARY KEY, source_slug TEXT NOT NULL, release_version TEXT NOT NULL,
  source_url TEXT, license TEXT NOT NULL CHECK(length(license)>0),
  attribution TEXT NOT NULL CHECK(length(attribution)>0),
  redistributable INTEGER NOT NULL CHECK(redistributable IN (0,1)),
  input_sha256 TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  UNIQUE(source_slug,release_version,input_sha256)
);
CREATE TABLE source_record(
  id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES source_release(id),
  source_key TEXT NOT NULL, locator TEXT,
  UNIQUE(release_id,source_key)
);
CREATE TABLE topic(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE CHECK(length(slug)>0),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title_en TEXT NOT NULL CHECK(length(title_en)>0), title_zh TEXT, title_vi TEXT,
  parent_id TEXT REFERENCES topic(id), order_no INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE topic_member(
  topic_id TEXT NOT NULL REFERENCES topic(id), lexeme_ref TEXT NOT NULL CHECK(length(lexeme_ref)>0),
  evidence TEXT NOT NULL CHECK(evidence IN ('source','mapped','reviewed','inferred')),
  rule_id TEXT, source_record_id TEXT REFERENCES source_record(id),
  reviewed_by TEXT, reviewed_on TEXT,
  PRIMARY KEY(topic_id,lexeme_ref),
  CHECK(evidence<>'mapped' OR rule_id IS NOT NULL),
  CHECK(evidence NOT IN ('source','mapped') OR source_record_id IS NOT NULL),
  CHECK(evidence<>'reviewed' OR (reviewed_by IS NOT NULL AND reviewed_on IS NOT NULL))
);
CREATE TABLE lesson(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE CHECK(length(slug)>0),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title_en TEXT NOT NULL CHECK(length(title_en)>0), title_zh TEXT,
  level_scale TEXT, level_label TEXT, curation_label TEXT,
  topic_id TEXT REFERENCES topic(id), order_no INTEGER NOT NULL DEFAULT 0,
  CHECK((level_scale IS NULL) = (level_label IS NULL))
);
CREATE TABLE lesson_item(
  lesson_id TEXT NOT NULL REFERENCES lesson(id), ord INTEGER NOT NULL CHECK(ord>=0),
  lexeme_ref TEXT NOT NULL CHECK(length(lexeme_ref)>0), sense_ref TEXT,
  teach_gloss_text TEXT, teach_gloss_lang TEXT, teach_gloss_evidence TEXT
    CHECK(teach_gloss_evidence IS NULL OR teach_gloss_evidence IN ('source','reviewed')),
  sentence_ref TEXT,
  evidence TEXT NOT NULL CHECK(evidence IN ('source','mapped','reviewed','inferred')),
  rule_id TEXT, source_record_id TEXT REFERENCES source_record(id),
  reviewed_by TEXT, reviewed_on TEXT,
  PRIMARY KEY(lesson_id,ord),
  CHECK((teach_gloss_text IS NULL) = (teach_gloss_lang IS NULL)),
  CHECK((teach_gloss_text IS NULL) = (teach_gloss_evidence IS NULL)),
  CHECK(evidence<>'mapped' OR rule_id IS NOT NULL),
  CHECK(evidence NOT IN ('source','mapped') OR source_record_id IS NOT NULL),
  CHECK(evidence<>'reviewed' OR (reviewed_by IS NOT NULL AND reviewed_on IS NOT NULL))
);
CREATE INDEX topic_member_by_lexeme ON topic_member(lexeme_ref);
CREATE INDEX lesson_item_by_lexeme ON lesson_item(lexeme_ref);
CREATE INDEX lesson_by_topic ON lesson(topic_id);
COMMIT;
