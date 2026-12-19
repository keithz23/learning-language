-- Reading pack schema v1 (Phase 8 slice A). Read-only at runtime. Separate file (reading.sqlite) and a separate pack kind from
-- the dictionary pack and from the learning pack (learning.sql stays at v1 so every existing learning pack keeps working).
-- Holds approved reading passages only: text split into paragraphs and sentences, vocabulary references by stable lexeme id,
-- and comprehension questions. Dictionary facts stay in content.sqlite.
-- Only approved, reviewed content can be stored: review_status is constrained to 'approved' and a reviewer and date are required.
-- Evidence classes allowed on vocabulary references: source | mapped | reviewed ('inferred' and 'generated' do not exist here).
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE rd_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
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
  title_en TEXT NOT NULL CHECK(length(title_en)>0), title_zh TEXT, order_no INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE passage(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE CHECK(length(slug)>0),
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh')),
  title TEXT NOT NULL CHECK(length(title)>0), title_alt TEXT, summary TEXT,
  topic_id TEXT REFERENCES topic(id),
  level_scale TEXT, level_label TEXT, curation_label TEXT,
  unit_kind TEXT NOT NULL CHECK(unit_kind IN ('word','char')), unit_count INTEGER NOT NULL CHECK(unit_count>0),
  est_minutes INTEGER NOT NULL CHECK(est_minutes>=1),
  source_record_id TEXT NOT NULL REFERENCES source_record(id),
  review_status TEXT NOT NULL CHECK(review_status='approved'),
  reviewed_by TEXT NOT NULL CHECK(length(reviewed_by)>0), reviewed_on TEXT NOT NULL,
  order_no INTEGER NOT NULL DEFAULT 0,
  CHECK((level_scale IS NULL) = (level_label IS NULL))
);
CREATE TABLE sentence(
  passage_id TEXT NOT NULL REFERENCES passage(id), ord INTEGER NOT NULL CHECK(ord>=0),
  para_no INTEGER NOT NULL CHECK(para_no>=0), text TEXT NOT NULL CHECK(length(trim(text))>0),
  translation_text TEXT, translation_lang TEXT,
  translation_evidence TEXT CHECK(translation_evidence IS NULL OR translation_evidence IN ('source','reviewed')),
  PRIMARY KEY(passage_id,ord),
  CHECK((translation_text IS NULL) = (translation_lang IS NULL)),
  CHECK((translation_text IS NULL) = (translation_evidence IS NULL))
);
CREATE TABLE passage_vocab(
  passage_id TEXT NOT NULL, sentence_ord INTEGER NOT NULL, ord INTEGER NOT NULL CHECK(ord>=0),
  surface TEXT NOT NULL CHECK(length(surface)>0),
  lexeme_ref TEXT NOT NULL CHECK(length(lexeme_ref)>0), sense_ref TEXT,
  evidence TEXT NOT NULL CHECK(evidence IN ('source','mapped','reviewed')),
  rule_id TEXT, source_record_id TEXT REFERENCES source_record(id), reviewed_by TEXT, reviewed_on TEXT,
  PRIMARY KEY(passage_id,sentence_ord,ord),
  FOREIGN KEY(passage_id,sentence_ord) REFERENCES sentence(passage_id,ord),
  CHECK(evidence<>'mapped' OR rule_id IS NOT NULL),
  CHECK(evidence NOT IN ('source','mapped') OR source_record_id IS NOT NULL),
  CHECK(evidence<>'reviewed' OR (reviewed_by IS NOT NULL AND reviewed_on IS NOT NULL))
);
CREATE TABLE question(
  passage_id TEXT NOT NULL REFERENCES passage(id), ord INTEGER NOT NULL CHECK(ord>=0),
  kind TEXT NOT NULL CHECK(kind IN ('mcq','tf','vocab','cloze')),
  prompt TEXT NOT NULL CHECK(length(trim(prompt))>0),
  explanation TEXT NOT NULL CHECK(length(trim(explanation))>0),
  sentence_ord INTEGER, lexeme_ref TEXT,
  evidence TEXT NOT NULL CHECK(evidence IN ('source','reviewed')),
  source_record_id TEXT REFERENCES source_record(id), reviewed_by TEXT, reviewed_on TEXT,
  PRIMARY KEY(passage_id,ord),
  FOREIGN KEY(passage_id,sentence_ord) REFERENCES sentence(passage_id,ord),
  CHECK(evidence<>'source' OR source_record_id IS NOT NULL),
  CHECK(evidence<>'reviewed' OR (reviewed_by IS NOT NULL AND reviewed_on IS NOT NULL))
);
-- mcq / vocab / tf: the options (exactly one correct). cloze: the accepted answers (all correct).
CREATE TABLE choice(
  passage_id TEXT NOT NULL, q_ord INTEGER NOT NULL, ord INTEGER NOT NULL CHECK(ord>=0),
  text TEXT NOT NULL CHECK(length(trim(text))>0), is_correct INTEGER NOT NULL CHECK(is_correct IN (0,1)),
  PRIMARY KEY(passage_id,q_ord,ord),
  FOREIGN KEY(passage_id,q_ord) REFERENCES question(passage_id,ord)
);
CREATE INDEX passage_by_lang ON passage(language_code,order_no);
CREATE INDEX passage_by_topic ON passage(topic_id);
CREATE INDEX vocab_by_lexeme ON passage_vocab(lexeme_ref);
COMMIT;
