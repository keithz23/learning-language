-- Candidate v0.2 content schema. Read-only at runtime.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE IF NOT EXISTS schema_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR REPLACE INTO schema_meta VALUES('schema_version','2');
CREATE TABLE IF NOT EXISTS source_release(
  id TEXT PRIMARY KEY, source_slug TEXT NOT NULL, release_version TEXT NOT NULL,
  source_url TEXT, license TEXT NOT NULL, attribution TEXT NOT NULL,
  input_sha256 TEXT NOT NULL, retrieved_at TEXT NOT NULL,
  UNIQUE(source_slug,release_version,input_sha256)
);
CREATE TABLE IF NOT EXISTS source_record(
  id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES source_release(id),
  source_key TEXT NOT NULL, locator TEXT, original_text TEXT, raw_metadata_json TEXT,
  UNIQUE(release_id,source_key)
);
CREATE TABLE IF NOT EXISTS lexeme(
  id TEXT PRIMARY KEY, identity_key TEXT NOT NULL UNIQUE,
  language_code TEXT NOT NULL CHECK(language_code IN ('en','zh','vi')),
  locale TEXT NOT NULL, lemma TEXT NOT NULL CHECK(length(lemma)>0),
  lookup_key TEXT NOT NULL, part_of_speech TEXT, source_record_id TEXT NOT NULL REFERENCES source_record(id)
);
CREATE INDEX IF NOT EXISTS lexeme_lookup ON lexeme(language_code,lookup_key);
CREATE TABLE IF NOT EXISTS form(
  id TEXT PRIMARY KEY, lexeme_id TEXT NOT NULL REFERENCES lexeme(id),
  text TEXT NOT NULL, lookup_key TEXT NOT NULL, script TEXT NOT NULL, locale TEXT NOT NULL,
  kind TEXT NOT NULL, source_record_id TEXT NOT NULL REFERENCES source_record(id),
  UNIQUE(lexeme_id,text,script,locale,kind,source_record_id)
);
CREATE INDEX IF NOT EXISTS form_lookup ON form(lookup_key);
CREATE TABLE IF NOT EXISTS sense(
  id TEXT PRIMARY KEY, lexeme_id TEXT NOT NULL REFERENCES lexeme(id),
  source_record_id TEXT NOT NULL REFERENCES source_record(id),
  source_sense_key TEXT NOT NULL, definition TEXT, definition_language TEXT, usage_note TEXT,
  UNIQUE(source_record_id,source_sense_key)
);
CREATE TABLE IF NOT EXISTS gloss(
  id TEXT PRIMARY KEY, sense_id TEXT NOT NULL REFERENCES sense(id),
  language TEXT NOT NULL, text TEXT NOT NULL, source_record_id TEXT NOT NULL REFERENCES source_record(id),
  quality TEXT NOT NULL CHECK(quality IN ('source','verified','unverified','synthetic')),
  UNIQUE(sense_id,language,text,source_record_id)
);
CREATE TABLE IF NOT EXISTS pronunciation(
  id TEXT PRIMARY KEY, lexeme_id TEXT NOT NULL REFERENCES lexeme(id),
  sense_id TEXT REFERENCES sense(id), locale TEXT NOT NULL, type TEXT NOT NULL,
  value TEXT NOT NULL, source_record_id TEXT NOT NULL REFERENCES source_record(id),
  UNIQUE(lexeme_id,type,value,source_record_id)
);
CREATE TABLE IF NOT EXISTS level_assignment(
  id TEXT PRIMARY KEY, lexeme_id TEXT NOT NULL REFERENCES lexeme(id), scale TEXT NOT NULL,
  level_label TEXT NOT NULL, source_record_id TEXT NOT NULL REFERENCES source_record(id),
  UNIQUE(lexeme_id,scale,level_label,source_record_id)
);
CREATE TABLE IF NOT EXISTS sentence(
  id TEXT PRIMARY KEY, locale TEXT NOT NULL, text TEXT NOT NULL CHECK(length(text)>0),
  source_record_id TEXT NOT NULL REFERENCES source_record(id),
  quality TEXT NOT NULL CHECK(quality IN ('source','verified','unverified','synthetic'))
);
CREATE TABLE IF NOT EXISTS sentence_translation(
  id TEXT PRIMARY KEY, sentence_id TEXT NOT NULL REFERENCES sentence(id),
  locale TEXT NOT NULL, text TEXT NOT NULL, source_record_id TEXT NOT NULL REFERENCES source_record(id),
  quality TEXT NOT NULL CHECK(quality IN ('source','verified','unverified','synthetic')),
  UNIQUE(sentence_id,locale,source_record_id)
);
CREATE TABLE IF NOT EXISTS sentence_lexeme(
  sentence_id TEXT NOT NULL REFERENCES sentence(id), lexeme_id TEXT NOT NULL REFERENCES lexeme(id),
  PRIMARY KEY(sentence_id,lexeme_id)
);
CREATE TABLE IF NOT EXISTS audio(
  id TEXT PRIMARY KEY, relative_path TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes>=0),
  duration_ms INTEGER CHECK(duration_ms>=0), locale TEXT NOT NULL, license TEXT NOT NULL,
  source_record_id TEXT NOT NULL REFERENCES source_record(id),
  sentence_id TEXT REFERENCES sentence(id), pronunciation_id TEXT REFERENCES pronunciation(id),
  CHECK((sentence_id IS NOT NULL) <> (pronunciation_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS grammar_point(
  id TEXT PRIMARY KEY, locale TEXT NOT NULL, title TEXT NOT NULL,
  scale TEXT, level_label TEXT, description TEXT,
  source_record_id TEXT NOT NULL REFERENCES source_record(id)
);
CREATE TABLE IF NOT EXISTS content_redirect(
  old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL REFERENCES lexeme(id), CHECK(old_id<>new_id)
);
COMMIT;
