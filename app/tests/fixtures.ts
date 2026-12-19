import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { USER_SCHEMA_SQL } from "../src/lib/userSchema.ts";
import { migrateUserDb } from "../src/lib/migrate.ts";

export const adapt = (db: DatabaseSync): any => ({
  execAsync: async (s: string) => db.exec(s),
  getAllAsync: async (s: string, p: any[] = []) => db.prepare(s).all(...p),
  getFirstAsync: async (s: string, p: any[] = []) => db.prepare(s).get(...p) ?? null,
  runAsync: async (s: string, p: any[] = []) => ({ changes: Number(db.prepare(s).run(...p).changes) }),
});
const CONTENT_SQL = readFileSync(new URL("../../data/schema/content.sql", import.meta.url), "utf8");

// Synthetic fixture dictionary (not real data): english words with levels, chinese words with pinyin and glosses.
export function fixture() {
  const m = new DatabaseSync(":memory:");
  m.exec(CONTENT_SQL);
  m.exec("INSERT INTO source_release VALUES('r','fx','1',NULL,'TEST','synthetic','h','2026-01-01'); INSERT INTO source_record(id,release_id,source_key) VALUES('sr','r','k')");
  let n = 0;
  const lex = (id: string, lang: string, lemma: string, pos: string | null) =>
    m.prepare("INSERT INTO lexeme(id,identity_key,language_code,locale,lemma,lookup_key,part_of_speech,source_record_id) VALUES (?,?,?,?,?,?,?,'sr')").run(id, `${lang}|${id}`, lang, lang === "en" ? "en" : "zh-TW", lemma, lemma.toLowerCase(), pos);
  const level = (id: string, scale: string, label: string) =>
    m.prepare("INSERT INTO level_assignment(id,lexeme_id,scale,level_label,source_record_id) VALUES (?,?,?,?,'sr')").run(`lv${n++}`, id, scale, label);
  const gloss = (id: string, text: string, quality = "source") => {
    const sid = `s${n++}`;
    m.prepare("INSERT INTO sense(id,lexeme_id,source_record_id,source_sense_key) VALUES (?,?,'sr',?)").run(sid, id, sid);
    m.prepare("INSERT INTO gloss(id,sense_id,language,text,source_record_id,quality) VALUES (?,?,?,?,'sr',?)").run(`g${n++}`, sid, "en", text, quality);
  };
  const pin = (id: string, num: string, marked: string) => {
    m.prepare("INSERT INTO pronunciation(id,lexeme_id,locale,type,value,source_record_id) VALUES (?,?,'zh-TW','pinyin-numbered',?,'sr')").run(`p${n++}`, id, num);
    m.prepare("INSERT INTO pronunciation(id,lexeme_id,locale,type,value,source_record_id) VALUES (?,?,'zh-TW','pinyin-marked',?,'sr')").run(`p${n++}`, id, marked);
  };
  for (const [id, w, pos, lv] of [["e1", "apple", "noun", "A1"], ["e2", "Banana", "noun", "A1"], ["e3", "cat", "noun", "A1"], ["e4", "run", "verb", "A1"], ["e5", "dog", "noun", "A2"], ["e6", "ant", "noun", "A1"]] as const) {
    lex(id, "en", w, pos);
    level(id, "CEFR-J", lv);
  }
  lex("e7", "en", "zeal", "noun"); level("e7", "CEFR-J-Octanove", "C1");
  // Chinese: b-words
  lex("z1", "zh", "杯", null); pin("z1", "bei1", "bēi"); gloss("z1", "cup");
  lex("z2", "zh", "杯子", null); pin("z2", "bei1 zi5", "bēizi"); gloss("z2", "cup; glass");
  lex("z3", "zh", "白", null); pin("z3", "bai2", "bái"); gloss("z3", "white");
  lex("z4", "zh", "白", null); pin("z4", "Bai2", "Bái"); gloss("z4", "surname Bai");
  lex("z5", "zh", "佰", null); pin("z5", "bai3", "bǎi"); gloss("z5", "variant of 百[bai3]");
  lex("z6", "zh", "百科全書", null); pin("z6", "bai3 ke1 quan2 shu1", "bǎikē quánshū"); gloss("z6", "encyclopedia"); gloss("z6", "unchecked guess", "unverified");
  lex("z7", "zh", "你", null); pin("z7", "ni3", "nǐ"); gloss("z7", "you");
  return m;
}
export async function userDb() {
  const u = new DatabaseSync(":memory:"); u.exec(USER_SCHEMA_SQL);
  const db = adapt(u); await migrateUserDb(db);
  return { u, db };
}
export const save = (u: DatabaseSync, lang: string, ref: string) =>
  u.prepare("INSERT INTO saved_word(id,content_ref,language_code,snapshot_json,status,created_at_utc) VALUES (?,?,?,?,?,?)").run("sw-" + ref, ref, lang, "{}", "new", "2026-01-01T00:00:00.000Z");

