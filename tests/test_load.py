"""Tests for the loader (normalized rows -> content.sqlite).

tests/fixtures/fixture-* and synthetic_vi.json are hand-written SYNTHETIC data.
The real-data test is skipped with "NOT RUN: raw/ missing" when raw/ is absent.
"""
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl.cedict import parse_cedict
from etl.cefrj import SCALE_CEFRJ, SCALE_OCTANOVE, parse_cefrj
from etl.identity import zh_identity_key
from etl.records import AdapterResult, Parsed
from etl.load import (ReleaseMeta, load_cedict, load_en_levels,
                      load_synthetic_vi, logical_dump)
from etl.schema import create_content_db

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
RAW = ROOT / "raw"
CEFRJ_H = ["headword", "pos", "CEFR", "CoreInventory 1", "CoreInventory 2", "Threshold"]
OCT_H = ["headword", "pos", "CEFR", "notes"]
REAL_CEFRJ = RAW / "cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv"
REAL_OCT = RAW / "cefr-j-octanove-c1c2/1.0/octanove-vocabulary-profile-c1c2-1.0.csv"
REAL_CEDICT = RAW / "cc-cedict/2026-12-17/cedict_1_0_ts_utf-8_mdbg.txt"


def rel(slug, version="1", sha="0" * 64):
    return ReleaseMeta(slug=slug, version=version, url=None, license="TEST",
                       attribution="test", input_sha256=sha, retrieved_at="2026-01-01")


def build(db_path, *, fixture=True, cedict=None, oct_name="fixture-octanove_sample.csv",
          vi=True, cefrj_name="fixture-cefrj_sample.csv", ver="1"):
    con = create_content_db(db_path, pack_id="t", pack_version="1", fixture=fixture)
    try:
        load_en_levels(con, rel("fixture-cefrj", ver, "a" * 64 if ver == "1" else "A" * 64),
                       parse_cefrj(FIX / cefrj_name, scale=SCALE_CEFRJ, expect_header=CEFRJ_H))
        load_en_levels(con, rel("fixture-octanove", ver, "b" * 64 if ver == "1" else "B" * 64),
                       parse_cefrj(FIX / oct_name, scale=SCALE_OCTANOVE, expect_header=OCT_H))
        load_cedict(con, rel("fixture-cedict", ver, "c" * 64 if ver == "1" else "C" * 64),
                    parse_cedict(cedict or FIX / "fixture-cedict_sample.txt"))
        if vi:
            load_synthetic_vi(con, rel("fixture-synthetic-vi", ver, "d" * 64 if ver == "1" else "D" * 64), FIX / "synthetic_vi.json")
    finally:
        con.close()


class LoaderBase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def q(self, db, sql, args=()):
        con = sqlite3.connect(str(db))
        try:
            return con.execute(sql, args).fetchall()
        finally:
            con.close()


class FixtureLoadTests(LoaderBase):
    def setUp(self):
        super().setUp()
        self.db = self.tmp / "a.sqlite"
        build(self.db, oct_name="fixture-octanove_overlap.csv")

    def test_every_row_has_source_record(self):
        for table in ("lexeme", "form", "sense", "gloss", "pronunciation", "level_assignment"):
            n = self.q(self.db, f"SELECT count(*) FROM {table}")[0][0]
            self.assertGreater(n, 0, table)
            orphans = self.q(self.db, f"SELECT count(*) FROM {table} t LEFT JOIN source_record s "
                                      "ON s.id=t.source_record_id WHERE s.id IS NULL")[0][0]
            self.assertEqual(orphans, 0, table)

    def test_integrity_and_fk_clean(self):
        self.assertEqual(self.q(self.db, "PRAGMA foreign_key_check"), [])
        self.assertEqual(self.q(self.db, "PRAGMA integrity_check"), [("ok",)])

    def test_xing_two_lexemes(self):
        rows = self.q(self.db, "SELECT identity_key FROM lexeme WHERE lemma='行' ORDER BY 1")
        self.assertEqual(rows, [("zh|行|行|hang2",), ("zh|行|行|xing2",)])

    def test_hans_form_only_when_different(self):
        rows = self.q(self.db, "SELECT l.lemma,f.text,f.script,f.kind FROM form f JOIN lexeme l "
                               "ON l.id=f.lexeme_id WHERE l.language_code='zh' AND f.kind='simplified'")
        lemmas = {r[0] for r in rows}
        self.assertIn("學習", lemmas)
        self.assertNotIn("行", lemmas)
        self.assertTrue(all(r[2] == "Hans" for r in rows))
        hant = self.q(self.db, "SELECT count(*) FROM form WHERE kind='lemma' AND script='Hant'")[0][0]
        self.assertEqual(hant, self.q(self.db, "SELECT count(*) FROM lexeme WHERE language_code='zh'")[0][0])

    def test_pinyin_numbered_verbatim_and_marked_derived(self):
        rows = dict(self.q(self.db, "SELECT p.type,p.value FROM pronunciation p JOIN lexeme l "
                                    "ON l.id=p.lexeme_id WHERE l.identity_key='zh|綠|绿|lu:4'"))
        self.assertEqual(rows["pinyin-numbered"], "lu:4")
        self.assertEqual(rows["pinyin-marked"], "lǜ")

    def test_locales(self):
        self.assertEqual(self.q(self.db, "SELECT DISTINCT locale FROM lexeme WHERE language_code='zh'"), [("zh",)])
        self.assertEqual(self.q(self.db, "SELECT DISTINCT locale FROM lexeme WHERE language_code='en'"), [("en",)])

    def test_english_forms_lemma_and_variants(self):
        rows = self.q(self.db, "SELECT f.text,f.kind,f.script FROM form f JOIN lexeme l ON l.id=f.lexeme_id "
                               "WHERE l.identity_key='en|analyze|verb' ORDER BY f.text")
        self.assertEqual(rows, [("analyse", "variant", "Latn"), ("analyze", "lemma", "Latn")])

    def test_sense_ordinal_is_gloss_index(self):
        rows = self.q(self.db, "SELECT s.source_sense_key,g.text,g.language,g.quality FROM sense s "
                               "JOIN gloss g ON g.sense_id=s.id JOIN lexeme l ON l.id=s.lexeme_id "
                               "WHERE l.identity_key='zh|行|行|xing2' ORDER BY s.source_sense_key")
        self.assertEqual(rows[0], ("0", "to walk", "en", "source"))
        self.assertEqual(rows[2], ("2", "OK", "en", "source"))

    def test_overlap_lexeme_two_levels_two_scales(self):
        rows = self.q(self.db, "SELECT scale,level_label FROM level_assignment la JOIN lexeme l "
                               "ON l.id=la.lexeme_id WHERE l.identity_key='en|book|noun' ORDER BY scale")
        self.assertEqual(rows, [("CEFR-J", "A1"), ("CEFR-J-Octanove", "C1")])
        self.assertEqual(self.q(self.db, "SELECT count(*) FROM lexeme WHERE identity_key='en|book|noun'"), [(1,)])

    def test_case_variants_are_separate_lexemes_one_level_each(self):
        db = self.tmp / "case_en.sqlite"
        build(db, cefrj_name="fixture-cefrj_case.csv")
        rows = self.q(db, "SELECT l.identity_key,l.lemma,l.lookup_key,la.level_label FROM lexeme l "
                          "JOIN level_assignment la ON la.lexeme_id=l.id WHERE l.lemma IN ('March','march') "
                          "ORDER BY 1")
        self.assertEqual(rows, [("en|March|noun", "March", "march", "A1"),
                                ("en|march|noun", "march", "march", "B1")])
        two = self.q(db, "SELECT lexeme_id,scale,count(*) c FROM level_assignment GROUP BY 1,2 HAVING c>1")
        self.assertEqual(two, [])

    def test_variant_equal_to_lemma_makes_no_variant_form(self):
        db = self.tmp / "self_variant.sqlite"
        build(db, cefrj_name="fixture-cefrj_case.csv")
        rows = self.q(db, "SELECT f.text,f.kind FROM form f JOIN lexeme l ON l.id=f.lexeme_id "
                          "WHERE l.identity_key='en|emphasize|verb'")
        self.assertEqual(rows, [("emphasize", "lemma")])

    def test_lexeme_id_collision_with_different_lemma_is_refused(self):
        con = create_content_db(self.tmp / "g.sqlite", pack_id="t", pack_version="1", fixture=True)
        self.addCleanup(con.close)
        res = parse_cefrj(FIX / "fixture-cefrj_case.csv", scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        load_en_levels(con, rel("fixture-cefrj"), res)
        res2 = AdapterResult(records=[Parsed("x|noun", "row 1", "x,noun,C1", {},
                             {"lemma": "March", "variants": [], "pos": "noun", "level": "C1", "scale": SCALE_OCTANOVE})])
        con.execute("UPDATE lexeme SET lemma='MARCH' WHERE identity_key='en|March|noun'")
        con.commit()
        with self.assertRaises(ValueError):
            load_en_levels(con, rel("fixture-octanove"), res2)
        self.assertEqual(con.execute("SELECT count(*) FROM source_record").fetchone()[0], 3)

    def test_loader_rejects_unknown_scale(self):
        con = create_content_db(self.tmp / "s.sqlite", pack_id="t", pack_version="1", fixture=True)
        self.addCleanup(con.close)
        res = AdapterResult(records=[Parsed("x|noun", "row 1", "x,noun,A1", {},
                            {"lemma": "x", "variants": [], "pos": "noun", "level": "A1", "scale": "cefrj"})])
        with self.assertRaises(ValueError) as cm:
            load_en_levels(con, rel("fixture-cefrj"), res)
        self.assertIn("scale", str(cm.exception))
        self.assertEqual(con.execute("SELECT count(*) FROM source_record").fetchone()[0], 0)

    def test_octanove_merged_rows_in_raw_metadata(self):
        db = self.tmp / "m.sqlite"
        build(db)
        rows = self.q(db, "SELECT raw_metadata_json,original_text FROM source_record WHERE source_key='cloak|noun'")
        self.assertEqual(len(rows), 1)
        self.assertEqual(len(json.loads(rows[0][0])["merged_rows"]), 2)
        self.assertIn("cloak", rows[0][1])

    def test_source_record_unique_per_release(self):
        dup = self.q(self.db, "SELECT release_id,source_key,count(*) c FROM source_record "
                              "GROUP BY 1,2 HAVING c>1")
        self.assertEqual(dup, [])
        con = create_content_db(self.tmp / "d.sqlite", pack_id="t", pack_version="1", fixture=True)
        self.addCleanup(con.close)
        res = parse_cedict(FIX / "fixture-cedict_sample.txt")
        load_cedict(con, rel("fixture-cedict"), res)
        with self.assertRaises(sqlite3.IntegrityError):
            load_cedict(con, rel("fixture-cedict"), res)
        n = con.execute("SELECT count(*) FROM source_record").fetchone()[0]
        self.assertEqual(n, len(res.records))

    def test_pinyin_case_homographs_are_separate_lexemes(self):
        db = self.tmp / "case.sqlite"
        con = create_content_db(db, pack_id="t", pack_version="1", fixture=True)
        load_cedict(con, rel("fixture-cedict"), parse_cedict(FIX / "fixture-cedict_case.txt"))
        con.close()
        rows = self.q(db, "SELECT l.identity_key,count(DISTINCT s.id),group_concat(g.text,'; ') FROM lexeme l "
                          "JOIN sense s ON s.lexeme_id=l.id JOIN gloss g ON g.sense_id=s.id "
                          "GROUP BY l.id ORDER BY 1")
        self.assertEqual([(r[0], r[1]) for r in rows], [("zh|三|三|San1", 1), ("zh|三|三|san1", 2)])
        self.assertIn("surname", rows[0][2])
        self.assertIn("three", rows[1][2])

    def test_same_trad_pinyin_different_simp_are_distinct_lexemes(self):
        db = self.tmp / "simp.sqlite"
        con = create_content_db(db, pack_id="t", pack_version="1", fixture=True)
        load_cedict(con, rel("fixture-cedict"), parse_cedict(FIX / "fixture-cedict_simpclash.txt"))
        con.close()
        rows = self.q(db, "SELECT l.identity_key,f.text,g.text FROM lexeme l JOIN form f ON f.lexeme_id=l.id "
                          "AND f.kind='simplified' JOIN sense s ON s.lexeme_id=l.id JOIN gloss g ON g.sense_id=s.id "
                          "ORDER BY 1")
        self.assertEqual(rows, [("zh|執著|执着|zhi2 zhuo2", "执着", "persistent (synthetic)"),
                                ("zh|執著|执著|zhi2 zhuo2", "执著", "variant (synthetic)")])

    def test_duplicate_identity_guard_raises_naming_key(self):
        con = create_content_db(self.tmp / "c.sqlite", pack_id="t", pack_version="1", fixture=True)
        self.addCleanup(con.close)
        f = {"trad": "字", "simp": "字", "pinyin_numbered": "zi4", "glosses": ["x"]}
        res = AdapterResult(records=[Parsed("k1", "line 1", "o1", {}, dict(f)),
                                     Parsed("k2", "line 2", "o2", {}, dict(f))])
        with self.assertRaises(ValueError) as cm:
            load_cedict(con, rel("fixture-cedict"), res)
        self.assertIn("zh|字|字|zi4", str(cm.exception))
        self.assertEqual(con.execute("SELECT count(*) FROM lexeme").fetchone()[0], 0)

    def test_untouched_tables_empty(self):
        for t in ("sentence", "sentence_translation", "sentence_lexeme", "audio",
                  "grammar_point", "content_redirect"):
            self.assertEqual(self.q(self.db, f"SELECT count(*) FROM {t}"), [(0,)], t)

    def test_level_rows_only_from_inputs(self):
        res1 = parse_cefrj(FIX / "fixture-cefrj_sample.csv", scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        res2 = parse_cefrj(FIX / "fixture-octanove_overlap.csv", scale=SCALE_OCTANOVE, expect_header=OCT_H)
        n = self.q(self.db, "SELECT count(*) FROM level_assignment")[0][0]
        self.assertEqual(n, len(res1.records) + len(res2.records))

    def test_synthetic_vi_rows(self):
        rows = self.q(self.db, "SELECT g.text,g.quality,g.language,l.identity_key,s.source_sense_key "
                               "FROM gloss g JOIN sense s ON s.id=g.sense_id JOIN lexeme l ON l.id=s.lexeme_id "
                               "WHERE g.language='vi' ORDER BY l.identity_key")
        self.assertEqual(len(rows), 3)
        for text, quality, *_ in rows:
            self.assertTrue(text.startswith("[SYNTHETIC]"))
            self.assertEqual(quality, "synthetic")
        self.assertIn(("zh|學習|学习|xue2 xi2", "1"), [(r[3], r[4]) for r in rows])


class RealStyleTests(LoaderBase):
    def test_no_vi_when_not_loaded(self):
        db = self.tmp / "r.sqlite"
        build(db, fixture=False, vi=False)
        self.assertEqual(self.q(db, "SELECT count(*) FROM gloss WHERE language='vi'"), [(0,)])

    def test_synthetic_vi_refused_on_non_fixture(self):
        con = create_content_db(self.tmp / "n.sqlite", pack_id="t", pack_version="1", fixture=False)
        self.addCleanup(con.close)
        load_cedict(con, rel("cedict"), parse_cedict(FIX / "fixture-cedict_sample.txt"))
        with self.assertRaises(ValueError):
            load_synthetic_vi(con, rel("fixture-synthetic-vi"), FIX / "synthetic_vi.json")
        self.assertEqual(con.execute("SELECT count(*) FROM gloss WHERE language='vi'").fetchone()[0], 0)

    def test_synthetic_vi_unknown_key_fails_loudly(self):
        con = create_content_db(self.tmp / "u.sqlite", pack_id="t", pack_version="1", fixture=True)
        self.addCleanup(con.close)
        load_cedict(con, rel("fixture-cedict"), parse_cedict(FIX / "fixture-cedict_sample.txt"))
        bad = self.tmp / "bad.json"
        for entry in ({"identity_key": "zh|無|无|wu2", "sense_ordinal": 0, "text": "[SYNTHETIC] x"},
                      {"identity_key": "zh|行|行|hang2", "sense_ordinal": 99, "text": "[SYNTHETIC] x"}):
            bad.write_text(json.dumps([entry]), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_synthetic_vi(con, rel("fixture-synthetic-vi"), bad)
        self.assertEqual(con.execute("SELECT count(*) FROM gloss WHERE language='vi'").fetchone()[0], 0)

    def test_rerun_logically_equal(self):
        a, b = self.tmp / "a.sqlite", self.tmp / "b.sqlite"
        build(a, oct_name="fixture-octanove_overlap.csv")
        build(b, oct_name="fixture-octanove_overlap.csv")
        da, db_ = logical_dump(a), logical_dump(b)
        self.assertEqual(da, db_)
        self.assertGreater(len(da["lexeme"]), 0)

    def test_ids_stable_when_gloss_changes(self):
        edited = self.tmp / "ced.txt"
        edited.write_text((FIX / "fixture-cedict_sample.txt").read_text(encoding="utf-8")
                          .replace("/row/line/", "/ROWS/line/"), encoding="utf-8")
        a, b = self.tmp / "a.sqlite", self.tmp / "b.sqlite"
        build(a, vi=False)
        build(b, vi=False, cedict=edited)
        da, db_ = logical_dump(a), logical_dump(b)
        for t in ("lexeme", "sense", "form", "pronunciation", "level_assignment"):
            self.assertEqual([r[0] for r in da[t]], [r[0] for r in db_[t]], t)
        ga = {r[0] for r in da["gloss"]}
        gb = {r[0] for r in db_["gloss"]}
        self.assertEqual(len(ga - gb), 1)
        self.assertEqual(len(gb - ga), 1)

    def test_ids_independent_of_release_version_and_sha(self):
        a, b = self.tmp / "a.sqlite", self.tmp / "b.sqlite"
        build(a, oct_name="fixture-octanove_overlap.csv", ver="1")
        build(b, oct_name="fixture-octanove_overlap.csv", ver="2")
        da, db_ = logical_dump(a), logical_dump(b)
        for t in ("lexeme", "form", "sense", "pronunciation", "level_assignment", "gloss"):
            ids_a, ids_b = [r[0] for r in da[t]], [r[0] for r in db_[t]]
            self.assertGreater(len(ids_a), 0, t)
            self.assertEqual(ids_a, ids_b, t)
        self.assertEqual(len([r for r in da["gloss"] if r[2] == "vi"]), 3)
        for t in ("source_release", "source_record"):
            self.assertTrue({r[0] for r in da[t]}.isdisjoint({r[0] for r in db_[t]}), t)

    def test_synthetic_vi_requires_prefix(self):
        con = create_content_db(self.tmp / "p.sqlite", pack_id="t", pack_version="1", fixture=True)
        self.addCleanup(con.close)
        load_cedict(con, rel("fixture-cedict"), parse_cedict(FIX / "fixture-cedict_sample.txt"))
        bad = self.tmp / "np.json"
        bad.write_text(json.dumps([{"identity_key": "zh|行|行|hang2", "sense_ordinal": 0,
                                    "text": "hàng thật"}]), encoding="utf-8")
        with self.assertRaises(ValueError):
            load_synthetic_vi(con, rel("fixture-synthetic-vi"), bad)
        self.assertEqual(con.execute("SELECT count(*) FROM gloss WHERE language='vi'").fetchone()[0], 0)

    def test_logical_dump_has_all_tables_sorted(self):
        db = self.tmp / "a.sqlite"
        build(db)
        d = logical_dump(db)
        for t in ("schema_meta", "source_release", "content_redirect", "audio"):
            self.assertIn(t, d)
        for rows in d.values():
            self.assertEqual(rows, sorted(rows, key=lambda r: [(v is None, str(type(v)), v) for v in r]))


@unittest.skipUnless(REAL_CEFRJ.exists() and REAL_OCT.exists() and REAL_CEDICT.exists(),
                     "NOT RUN: raw/ missing")
class RealDataTests(LoaderBase):
    @classmethod
    def setUpClass(cls):
        cls.cefrj = parse_cefrj(REAL_CEFRJ, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        cls.oct = parse_cefrj(REAL_OCT, scale=SCALE_OCTANOVE, expect_header=OCT_H)
        cls.ced = parse_cedict(REAL_CEDICT)

    def _load(self, path):
        con = create_content_db(path, pack_id="phase0-real", pack_version="0", fixture=False)
        try:
            load_en_levels(con, rel("cefrj", sha="a" * 64), self.cefrj)
            load_en_levels(con, rel("octanove", sha="b" * 64), self.oct)
            ced = self.ced
            load_cedict(con, rel("cedict", sha="c" * 64), ced)
            with self.assertRaises(ValueError):
                load_synthetic_vi(con, rel("fixture-synthetic-vi"), FIX / "synthetic_vi.json")
        finally:
            con.close()
        return ced

    def test_real_load(self):
        a, b = self.tmp / "a.sqlite", self.tmp / "b.sqlite"
        ced = self._load(a)
        self.assertEqual(self.q(a, "PRAGMA foreign_key_check"), [])
        tables = [r[0] for r in self.q(a, "SELECT name FROM sqlite_master WHERE type='table' ORDER BY 1")]
        counts = {t: self.q(a, f"SELECT count(*) FROM {t}")[0][0] for t in tables}
        print("\n[load real] " + " ".join(f"{t}={n}" for t, n in counts.items()))
        zh = self.q(a, "SELECT count(*) FROM lexeme WHERE language_code='zh'")[0][0]
        self.assertEqual(zh, len(ced.records))
        self.assertEqual(zh, 125595)
        self.assertEqual(self.q(a, "SELECT count(*) FROM gloss WHERE language='vi'"), [(0,)])
        # Locked counts (verified independently with python3 -I + sqlite3 on a temp-dir real build)
        self.assertEqual(self.q(a, "SELECT count(*) FROM lexeme WHERE language_code='en'"), [(9757,)])
        self.assertEqual(self.q(a, "SELECT count(*) FROM level_assignment"), [(9853,)])
        self.assertEqual(self.q(a, "SELECT count(*) FROM form"), [(213707,)])
        self.assertEqual(self.q(a, "SELECT count(*) FROM form f JOIN lexeme l ON l.id=f.lexeme_id "
                                   "WHERE l.language_code='en'"), [(9970,)])
        self.assertEqual(self.q(a, "SELECT count(*) FROM form f JOIN lexeme l ON l.id=f.lexeme_id "
                                   "WHERE f.kind='variant' AND f.text=l.lemma"), [(0,)])
        # no lexeme carries two levels on the same scale (case-merge regression: March A1 / march B1)
        self.assertEqual(self.q(a, "SELECT lexeme_id,scale,count(*) c FROM level_assignment "
                                   "GROUP BY 1,2 HAVING c>1"), [])
        self.assertEqual(self.q(a, "SELECT DISTINCT scale FROM level_assignment ORDER BY 1"),
                         [(SCALE_CEFRJ,), (SCALE_OCTANOVE,)])
        self.assertEqual(self.q(a, "SELECT count(*) FROM lexeme WHERE identity_key IN "
                                   "('en|March|noun','en|march|noun')"), [(2,)])
        self._load(b)
        self.assertEqual(logical_dump(a), logical_dump(b))


if __name__ == "__main__":
    unittest.main()
