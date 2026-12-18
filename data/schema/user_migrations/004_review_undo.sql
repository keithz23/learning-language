-- user schema v3 -> v4: review history stays append-only; an undone review is flagged, never deleted.
ALTER TABLE review_log ADD COLUMN undone_at_utc TEXT;
UPDATE schema_meta SET value = '4' WHERE key = 'schema_version';
