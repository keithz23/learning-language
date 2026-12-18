import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getDetail, resolveRef, search } from '../src/lib/contentDb.ts';

// Adapter exposing the two async methods contentDb needs, backed by node:sqlite (same SQLite engine family).
const adapt = (db: DatabaseSync): any => ({
  getAllAsync: async (sql: string, params: any[] = []) => db.prepare(sql).all(...params),
  getFirstAsync: async (sql: string, params: any[] = []) => db.prepare(sql).get(...params) ?? null,
});

test('resolveRef: active, redirect chain, cycle, unavailable, hop limit', async () => {
  const m = new DatabaseSync(':memory:');
  m.exec('CREATE TABLE lexeme(id TEXT PRIMARY KEY); CREATE TABLE content_redirect(old_id TEXT PRIMARY KEY, new_id TEXT)');
  m.exec("INSERT INTO lexeme VALUES('live'),('end')");
  m.exec("INSERT INTO content_redirect VALUES('a','b'),('b','end'),('x','y'),('y','x'),('z','nowhere')");
  for (let i = 0; i < 12; i++) m.exec(`INSERT INTO content_redirect VALUES('h${i}','h${i + 1}')`);
  const db = adapt(m);
  assert.deepEqual(await resolveRef(db, 'live'), { status: 'active', id: 'live' });
  assert.deepEqual(await resolveRef(db, 'a'), { status: 'redirected', id: 'end' });
  assert.deepEqual(await resolveRef(db, 'x'), { status: 'unavailable', id: null });
  assert.deepEqual(await resolveRef(db, 'z'), { status: 'unavailable', id: null });
  assert.deepEqual(await resolveRef(db, 'missing'), { status: 'unavailable', id: null });
  assert.deepEqual(await resolveRef(db, 'h0'), { status: 'unavailable', id: null }); // > MAX hops
});

const PACK = new URL('../../processed/phase0-real-device/20261218/content.sqlite', import.meta.url);
const real = existsSync(PACK);
const open = () => adapt(new DatabaseSync(PACK.pathname, { readOnly: true }));
const t = real ? test : test.skip;
if (!real) console.log('NOT RUN: real device pack not found under processed/ (contentdb real-data tests skipped)');

t('real pack: English headword is case-insensitive', async () => {
  const db = open();
  for (const q of ['apple', 'Apple', '  APPLE ']) {
    const h = await search(db, q);
    assert.ok(h.some((x) => x.lang === 'en' && x.lemma === 'apple' && x.matchedBy === 'headword'), q);
  }
});

t('real pack: Traditional headword and Simplified variant find the same entries', async () => {
  const db = open();
  const trad = await search(db, '蘋果');
  const simp = await search(db, '苹果');
  assert.ok(trad.length >= 1 && trad.every((x) => x.lang === 'zh' && x.lemma === '蘋果'));
  assert.ok(trad.every((x) => x.matchedBy === 'headword'));
  assert.deepEqual(new Set(simp.map((x) => x.id)), new Set(trad.map((x) => x.id)));
  assert.ok(simp.every((x) => x.matchedBy === 'form'));
});

t('real pack: numbered pinyin, spaced or not', async () => {
  const db = open();
  const a = await search(db, 'ping2 guo3');
  const b = await search(db, 'ping2guo3');
  assert.ok(a.some((x) => x.lemma === '蘋果') && a.every((x) => x.matchedBy === 'pinyin'));
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id));
});

t('real pack: unknown, empty and hostile input return no hits and do not throw', async () => {
  const db = open();
  assert.deepEqual(await search(db, 'zzzzqqqq'), []);
  assert.deepEqual(await search(db, '   '), []);
  assert.deepEqual(await search(db, "'; DROP TABLE lexeme; --"), []);
  assert.deepEqual(await search(db, '%'), []);
});

t('real pack: detail has attribution, pronunciations, meanings and Simplified form', async () => {
  const db = open();
  const [hit] = (await search(db, '蘋果')).filter((x) => x.readings[0] === 'píng guǒ');
  const d = await getDetail(db, hit.id);
  assert.ok(d);
  assert.ok(d!.senses.some((s) => s.glosses.some((g) => g.text.startsWith('apple'))));
  assert.ok(d!.forms.some((f) => f.kind === 'simplified' && f.text === '苹果'));
  assert.ok(d!.pronunciations.some((p) => p.type === 'pinyin-numbered' && p.value === 'ping2 guo3'));
  assert.ok(d!.sources.some((s) => s.slug === 'cc-cedict' && s.license.includes('CC BY-SA')));
  assert.equal(await getDetail(db, 'no-such-id'), null);
});

t('real pack: English entry carries a CEFR level and its source', async () => {
  const db = open();
  const [hit] = await search(db, 'apple');
  const d = await getDetail(db, hit.id);
  assert.ok(d!.levels.length >= 1);
  assert.ok(d!.sources.length >= 1);
});
