-- user schema v2 -> v3: words saved before decks existed join the default "Saved" deck (only if they are in no deck).
INSERT OR IGNORE INTO deck(id, language_code, name, created_at_utc)
  SELECT lower(hex(randomblob(16))), language_code, 'Saved', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    FROM (SELECT DISTINCT language_code FROM saved_word);
INSERT OR IGNORE INTO deck_word(deck_id, saved_word_id, added_at_utc)
  SELECT d.id, s.id, s.created_at_utc
    FROM saved_word s JOIN deck d ON d.language_code = s.language_code AND d.name = 'Saved'
   WHERE NOT EXISTS (SELECT 1 FROM deck_word w WHERE w.saved_word_id = s.id);
UPDATE schema_meta SET value = '3' WHERE key = 'schema_version';
