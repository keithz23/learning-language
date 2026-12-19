-- Audio pack schema v1 (Phase 9 slice F). Read-only at runtime. A SEPARATE pack kind (audio.sqlite) so reading.sqlite v1 and every
-- existing reading/learning pack stay valid and unchanged. Clips point at reading passages and sentences by their stable ids
-- (stable_id("reading-passage", slug) and the sentence `ord`); the text itself stays in the reading pack.
-- Audio is stored as blobs so a pack is one verifiable file; the app extracts a clip to a cache file only when it plays it.
-- Provenance is mandatory (license, attribution, origin, speaker/voice). Review: a production pack can hold only 'approved' clips;
-- 'preview' (unreviewed, for a labelled test device pack) is possible only when the pack is a fixture (enforced by the validator).
-- origin 'tts-generated' is machine-generated audio: production packs refuse it (validator), preview packs may carry it.
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE au_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE audio_clip(
  id TEXT PRIMARY KEY,
  passage_ref TEXT NOT NULL CHECK(length(passage_ref)>0),
  sentence_ord INTEGER CHECK(sentence_ord IS NULL OR sentence_ord>=0),
  locale TEXT NOT NULL CHECK(locale IN ('en-US','en-GB','zh-TW')),
  format TEXT NOT NULL CHECK(format IN ('m4a','mp3','ogg','wav')),
  duration_ms INTEGER NOT NULL CHECK(duration_ms>0 AND duration_ms<=3600000),
  start_ms INTEGER CHECK(start_ms IS NULL OR start_ms>=0), end_ms INTEGER CHECK(end_ms IS NULL OR end_ms>start_ms),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64), bytes INTEGER NOT NULL CHECK(bytes>0), data BLOB NOT NULL,
  origin TEXT NOT NULL CHECK(origin IN ('recorded','tts-generated')),
  speaker TEXT, voice TEXT, engine TEXT,
  source TEXT NOT NULL CHECK(length(source)>0), license TEXT NOT NULL CHECK(length(license)>0),
  attribution TEXT NOT NULL CHECK(length(attribution)>0), redistributable INTEGER NOT NULL CHECK(redistributable IN (0,1)),
  review_status TEXT NOT NULL CHECK(review_status IN ('approved','preview')),
  reviewed_by TEXT, reviewed_on TEXT,
  CHECK((start_ms IS NULL) = (end_ms IS NULL)),
  CHECK(review_status<>'approved' OR (length(coalesce(reviewed_by,''))>0 AND length(coalesce(reviewed_on,''))=10))
);
CREATE UNIQUE INDEX audio_clip_target ON audio_clip(passage_ref, coalesce(sentence_ord,-1), locale);
CREATE INDEX audio_clip_by_passage ON audio_clip(passage_ref);
COMMIT;
