// Read-only access to the active content pack. Never writes; never attached to user.sqlite.
import type { SQLiteDatabase } from 'expo-sqlite';
import { MAX_REDIRECT_HOPS, parseQuery } from './logic.ts';

export type Hit = {
  id: string;
  lang: string;
  lemma: string;
  pos: string | null;
  matchedBy: "headword" | "form" | "pinyin";
  readings: string[];
  preview: string[];
  definition: string | null; // first English definition (English words only); separate from translations
};
export type Detail = {
  id: string;
  lang: string;
  lemma: string;
  pos: string | null;
  locale: string;
  forms: { text: string; script: string; kind: string }[];
  pronunciations: { type: string; value: string; locale: string }[];
  levels: { scale: string; label: string }[];
  senses: {
    id: string;
    definition: string | null;
    usage: string | null;
    glosses: { text: string; language: string; quality: string }[];
  }[];
  sources: {
    slug: string;
    version: string;
    license: string;
    attribution: string;
  }[];
};

const MAX_HITS = 50;
const ph = (n: number) => Array(n).fill("?").join(",");

export async function search(
  db: SQLiteDatabase,
  input: string,
): Promise<Hit[]> {
  const q = parseQuery(input);
  if (!q.raw) return [];
  const found = new Map<string, Hit["matchedBy"]>();
  for (const [lang, key] of [
    ["en", q.key],
    ["zh", q.raw],
  ] as const) {
    const rows = await db.getAllAsync<{ id: string }>(
      "SELECT id FROM lexeme WHERE language_code = ? AND lookup_key = ? LIMIT ?",
      [lang, key, MAX_HITS],
    );
    for (const r of rows) if (!found.has(r.id)) found.set(r.id, "headword");
  }
  const keys = [...new Set([q.key, q.raw])];
  const forms = await db.getAllAsync<{ lexeme_id: string }>(
    `SELECT DISTINCT lexeme_id FROM form WHERE lookup_key IN (${ph(keys.length)}) LIMIT ?`,
    [...keys, MAX_HITS],
  );
  for (const r of forms)
    if (!found.has(r.lexeme_id)) found.set(r.lexeme_id, "form");
  if (q.pinyinCandidates.length) {
    const p = await db.getAllAsync<{ lexeme_id: string }>(
      `SELECT DISTINCT lexeme_id FROM pronunciation WHERE type = 'pinyin-numbered' AND value IN (${ph(q.pinyinCandidates.length)}) LIMIT ?`,
      [...q.pinyinCandidates, MAX_HITS],
    );
    for (const r of p)
      if (!found.has(r.lexeme_id)) found.set(r.lexeme_id, "pinyin");
  }
  const ids = [...found.keys()].slice(0, MAX_HITS);
  if (!ids.length) return [];
  const lex = await db.getAllAsync<{
    id: string;
    language_code: string;
    lemma: string;
    part_of_speech: string | null;
  }>(
    `SELECT id, language_code, lemma, part_of_speech FROM lexeme WHERE id IN (${ph(ids.length)})`,
    ids,
  );
  const glosses = await db.getAllAsync<{ lexeme_id: string; text: string }>(
    `SELECT s.lexeme_id, g.text FROM sense s JOIN gloss g ON g.sense_id = s.id WHERE s.lexeme_id IN (${ph(ids.length)})`,
    ids,
  );
  const prons = await db.getAllAsync<{ lexeme_id: string; value: string }>(
    `SELECT lexeme_id, value FROM pronunciation WHERE type = 'pinyin-marked' AND lexeme_id IN (${ph(ids.length)})`,
    ids,
  );
  const defRows = await db.getAllAsync<{ lexeme_id: string; definition: string }>(
    `SELECT lexeme_id, definition FROM sense WHERE lexeme_id IN (${ph(ids.length)}) AND definition_language = 'en' AND definition IS NOT NULL AND definition <> '' ORDER BY source_sense_key`,
    ids,
  );
  const firstDef = new Map<string, string>();
  for (const d of defRows) if (!firstDef.has(d.lexeme_id)) firstDef.set(d.lexeme_id, d.definition);
  const byId = new Map(lex.map((l) => [l.id, l]));
  const order = { headword: 0, form: 1, pinyin: 2 } as const;
  return ids
    .filter((id) => byId.has(id))
    .map((id) => {
      const l = byId.get(id)!;
      return {
        id,
        lang: l.language_code,
        lemma: l.lemma,
        pos: l.part_of_speech,
        matchedBy: found.get(id)!,
        readings: [
          ...new Set(
            prons.filter((p) => p.lexeme_id === id).map((p) => p.value),
          ),
        ].slice(0, 2),
        preview: glosses
          .filter((g) => g.lexeme_id === id)
          .map((g) => g.text)
          .slice(0, 3),
        definition: firstDef.get(id) ?? null,
      } as Hit;
    })
    .sort(
      (a, b) =>
        order[a.matchedBy] - order[b.matchedBy] ||
        a.lemma.localeCompare(b.lemma),
    );
}

export async function getDetail(
  db: SQLiteDatabase,
  id: string,
): Promise<Detail | null> {
  const l = await db.getFirstAsync<{
    id: string;
    language_code: string;
    lemma: string;
    part_of_speech: string | null;
    locale: string;
  }>(
    "SELECT id, language_code, lemma, part_of_speech, locale FROM lexeme WHERE id = ?",
    [id],
  );
  if (!l) return null;
  const forms = await db.getAllAsync<{
    text: string;
    script: string;
    kind: string;
  }>("SELECT text, script, kind FROM form WHERE lexeme_id = ?", [id]);
  const prons = await db.getAllAsync<{
    type: string;
    value: string;
    locale: string;
  }>("SELECT type, value, locale FROM pronunciation WHERE lexeme_id = ?", [id]);
  const levels = await db.getAllAsync<{ scale: string; level_label: string }>(
    "SELECT scale, level_label FROM level_assignment WHERE lexeme_id = ?",
    [id],
  );
  const senses = await db.getAllAsync<{
    id: string;
    definition: string | null;
    usage_note: string | null;
  }>(
    "SELECT id, definition, usage_note FROM sense WHERE lexeme_id = ? ORDER BY source_sense_key",
    [id],
  );
  const out: Detail["senses"] = [];
  for (const s of senses) {
    const g = await db.getAllAsync<{
      text: string;
      language: string;
      quality: string;
    }>("SELECT text, language, quality FROM gloss WHERE sense_id = ?", [s.id]);
    out.push({
      id: s.id,
      definition: s.definition,
      usage: s.usage_note,
      glosses: g,
    });
  }
  const sources = await db.getAllAsync<{
    source_slug: string;
    release_version: string;
    license: string;
    attribution: string;
  }>(
    `SELECT DISTINCT r.source_slug, r.release_version, r.license, r.attribution
       FROM source_release r JOIN source_record sr ON sr.release_id = r.id
      WHERE sr.id IN (
        SELECT source_record_id FROM lexeme WHERE id = ?1
        UNION SELECT source_record_id FROM sense WHERE lexeme_id = ?1
        UNION SELECT g.source_record_id FROM gloss g JOIN sense s ON s.id = g.sense_id WHERE s.lexeme_id = ?1
        UNION SELECT source_record_id FROM level_assignment WHERE lexeme_id = ?1
        UNION SELECT source_record_id FROM pronunciation WHERE lexeme_id = ?1)`,
    [id],
  );
  return {
    id: l.id,
    lang: l.language_code,
    lemma: l.lemma,
    pos: l.part_of_speech,
    locale: l.locale,
    forms,
    pronunciations: prons,
    levels: levels.map((x) => ({ scale: x.scale, label: x.level_label })),
    senses: out,
    sources: sources.map((s) => ({
      slug: s.source_slug,
      version: s.release_version,
      license: s.license,
      attribution: s.attribution,
    })),
  };
}

/** Same algorithm as etl/resolve.py: active id, else follow content_redirect (cycle-safe, max hops). */
export async function resolveRef(
  db: SQLiteDatabase,
  ref: string,
): Promise<{
  status: "active" | "redirected" | "unavailable";
  id: string | null;
}> {
  const exists = async (i: string) =>
    (await db.getFirstAsync("SELECT 1 AS x FROM lexeme WHERE id = ?", [i])) !=
    null;
  if (await exists(ref)) return { status: "active", id: ref };
  const seen = new Set([ref]);
  let cur = ref;
  for (let i = 0; i < MAX_REDIRECT_HOPS; i++) {
    const row = await db.getFirstAsync<{ new_id: string }>(
      "SELECT new_id FROM content_redirect WHERE old_id = ?",
      [cur],
    );
    if (!row) return { status: "unavailable", id: null };
    cur = row.new_id;
    if (seen.has(cur)) return { status: "unavailable", id: null };
    seen.add(cur);
    if (await exists(cur)) return { status: "redirected", id: cur };
  }
  return { status: "unavailable", id: null };
}
