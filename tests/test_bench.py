"""Tests for the benchmark / golden-query harness."""
import contextlib
import io
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import bench
from etl.cli import main

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
CLASSES = {"headword_lexeme", "form_lookup", "forms_of_lexeme", "senses_of_lexeme",
           "glosses_of_sense", "pron_of_lexeme", "levels_of_lexeme", "pinyin_search"}


class BenchCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.tmp, ignore_errors=True)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            code = main(["build", "--pack", "fixture", "--store", str(cls.tmp / "store"),
                         "--staging", str(cls.tmp / "staging"), "--raw", str(cls.tmp / "noraw"),
                         "--fixtures", str(FIX), "--pack-version", "1"])
        assert code == 0
        cls.db = cls.tmp / "store" / "phase0-fixture" / "1" / "content.sqlite"
        cls.sample = bench.make_sample(cls.db)

    def test_queries_names(self):
        self.assertEqual(set(bench.QUERIES), CLASSES)
        for sql, kind in bench.QUERIES.values():
            self.assertIn("?", sql)
            self.assertIn(kind, {"headword", "form", "lexeme", "sense", "pinyin"})

    @classmethod
    def reversed_copy(cls):
        """Copy of the fixture DB with every table's rows inserted in reverse rowid order."""
        dst = cls.tmp / "reversed.sqlite"
        if dst.exists():
            return dst
        src = sqlite3.connect(f"file:{cls.db}?mode=ro", uri=True)
        out = sqlite3.connect(dst)
        objs = src.execute("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL").fetchall()
        for typ, name, sql in objs:
            if typ == "table":
                out.execute(sql)
        for typ, name, sql in objs:
            if typ == "table":
                rows = src.execute(f'SELECT * FROM "{name}" ORDER BY rowid DESC').fetchall()
                if rows:
                    out.executemany(f'INSERT INTO "{name}" VALUES({",".join("?" * len(rows[0]))})', rows)
        for typ, name, sql in objs:
            if typ == "index":
                out.execute(sql)
        out.commit()
        out.close()
        src.close()
        return dst

    def q(self, sql, *a):
        con = sqlite3.connect(f"file:{self.db}?mode=ro", uri=True)
        try:
            return con.execute(sql, a).fetchall()
        finally:
            con.close()

    def lex(self):
        return self.q("SELECT id FROM lexeme WHERE language_code='zh' AND lookup_key=?", "學習")[0][0]

    def test_sample_deterministic_and_counts(self):
        self.assertEqual(self.sample, bench.make_sample(self.db))
        self.assertEqual(set(self.sample), {"headwords", "forms", "lexemes", "senses", "pinyin"})
        n = lambda sql: self.q(sql)[0][0]
        self.assertEqual(len(self.sample["headwords"]),
                         n("SELECT count(*) FROM (SELECT DISTINCT language_code,lookup_key FROM lexeme "
                           "WHERE language_code IN ('en','zh'))"))
        self.assertEqual(len(self.sample["lexemes"]),
                         n("SELECT count(*) FROM lexeme WHERE language_code IN ('en','zh')"))
        self.assertEqual(len(self.sample["senses"]), n("SELECT count(*) FROM sense"))
        self.assertEqual(len(self.sample["pinyin"]),
                         n("SELECT count(DISTINCT value) FROM pronunciation WHERE type='pinyin-numbered'"))
        self.assertEqual(len(self.sample["forms"]),
                         n("SELECT count(DISTINCT lookup_key) FROM form WHERE script='Hant'")
                         + n("SELECT count(DISTINCT lookup_key) FROM form WHERE script='Hans'"))

    def test_sample_independent_of_insertion_order(self):
        self.assertEqual(self.sample, bench.make_sample(self.reversed_copy()))

    def test_sample_seed_and_limits(self):
        small = bench.make_sample(self.db, n_en=2, n_zh=2, n_pinyin=1)
        self.assertEqual(len(small["pinyin"]), 1)
        self.assertEqual(len(small["lexemes"]), 4)

    def test_p95_rule(self):
        self.assertEqual(bench._p95([]), 0.0)
        self.assertEqual(bench._p95([5.0]), 5.0)
        self.assertEqual(bench._p95([3, 1, 2]), 3)
        self.assertEqual(bench._p95(list(range(20, 0, -1))), 20)  # max for n<=20
        self.assertEqual(bench._p95(list(range(100))), 95)  # index int(0.95*100)=95

    def test_golden_complete(self):
        g = bench.golden(self.db, self.sample)
        self.assertEqual(set(g), CLASSES)
        for cls, (sql, kind) in bench.QUERIES.items():
            self.assertEqual(len(g[cls]), len(self.sample[bench._SAMPLE_KEY[kind]]), cls)
            for params, rows in g[cls]:
                self.assertEqual(rows, sorted(rows, key=repr))
        self.assertTrue(g["headword_lexeme"])

    def test_golden_exact_rows_for_known_lexeme(self):
        lid = self.lex()
        sample = {"headwords": [["zh", "學習"]], "forms": ["學習"], "lexemes": [lid],
                  "senses": [self.q("SELECT id FROM sense WHERE lexeme_id=? ORDER BY id", lid)[0][0]],
                  "pinyin": [self.q("SELECT value FROM pronunciation WHERE lexeme_id=? AND "
                                    "type='pinyin-numbered'", lid)[0][0]]}
        g = bench.golden(self.db, sample)
        srt = lambda rows: sorted(([*r] for r in rows), key=repr)
        self.assertEqual(g["headword_lexeme"], [[["zh", "學習"], [[lid]]]])
        self.assertEqual(g["form_lookup"][0][1], srt(self.q("SELECT lexeme_id FROM form WHERE lookup_key=?", "學習")))
        self.assertGreaterEqual(len(g["form_lookup"][0][1]), 1)
        for cls, sql in (("forms_of_lexeme", "SELECT id,text,script,locale,kind FROM form WHERE lexeme_id=?"),
                         ("senses_of_lexeme", "SELECT id,source_sense_key FROM sense WHERE lexeme_id=?"),
                         ("pron_of_lexeme", "SELECT id,type,value FROM pronunciation WHERE lexeme_id=?"),
                         ("levels_of_lexeme", "SELECT scale,level_label FROM level_assignment WHERE lexeme_id=?")):
            self.assertEqual(g[cls][0][1], srt(self.q(sql, lid)), cls)
        self.assertEqual(len(g["forms_of_lexeme"][0][1]), 2)
        self.assertEqual(len(g["senses_of_lexeme"][0][1]), 2)  # kills LIMIT 1
        self.assertEqual(len(g["pron_of_lexeme"][0][1]), 2)
        sid = sample["senses"][0]
        self.assertEqual(g["glosses_of_sense"][0][1],
                         srt(self.q("SELECT id,language,text,quality FROM gloss WHERE sense_id=?", sid)))
        self.assertTrue(g["glosses_of_sense"][0][1])
        py = sample["pinyin"][0]
        self.assertEqual(g["pinyin_search"][0][1],
                         srt(self.q("SELECT lexeme_id FROM pronunciation WHERE type='pinyin-numbered' "
                                    "AND value=?", py)))
        self.assertIn([lid], g["pinyin_search"][0][1])

    def test_pinyin_query_only_numbered(self):
        # a marked-pinyin value must not match the numbered-pinyin query
        marked = self.q("SELECT value FROM pronunciation WHERE type='pinyin-marked' LIMIT 1")[0][0]
        con = sqlite3.connect(f"file:{self.db}?mode=ro", uri=True)
        try:
            self.assertEqual(con.execute(bench.QUERIES["pinyin_search"][0], (marked,)).fetchall(), [])
        finally:
            con.close()

    def test_golden_independent_of_row_order(self):
        self.assertEqual(bench.golden(self.db, self.sample),
                         bench.golden(self.reversed_copy(), self.sample))

    def test_plans(self):
        p = bench.plans(self.db, self.sample)
        self.assertEqual(set(p), CLASSES)
        self.assertIn("sense", p["senses_of_lexeme"])
        self.assertIn("pronunciation", p["pinyin_search"])

    def test_bench_pack(self):
        r = bench.bench_pack(self.db, self.sample, runs=2)
        self.assertEqual(r["cache"], "warm")
        self.assertGreater(r["size_bytes"], 0)
        self.assertIn("open_ms", r)
        self.assertEqual(r["size_bytes"], self.db.stat().st_size)
        self.assertIn("form", r["by_object_mb"])
        self.assertIn("schema parse", r["timing_note"])
        self.assertEqual(set(r["classes"]), CLASSES)
        for c in r["classes"].values():
            self.assertIsInstance(c["median_ms"], float)
            self.assertIsInstance(c["p95_ms"], float)
            self.assertGreater(c["median_ms"], 0)
            self.assertGreaterEqual(c["p95_ms"], c["median_ms"])
        self.assertEqual(set(r["plans"]), CLASSES)

    def _mk(self, p95, plan="SEARCH", n=1):
        return {"classes": {k: {"median_ms": p95, "p95_ms": p95, "n": n} for k in CLASSES},
                "plans": {k: plan for k in CLASSES}}

    def test_compare_gate(self):
        full, dev = self._mk(10.0), self._mk(12.0)
        self.assertTrue(all(v["ok"] for v in bench.compare(full, dev).values()))
        dev = self._mk(12.6)
        res = bench.compare(full, dev)
        self.assertTrue(all(not v["ok"] for v in res.values()))
        self.assertEqual(res["form_lookup"]["full_p95"], 10.0)
        self.assertEqual(res["form_lookup"]["device_p95"], 12.6)
        # 1 ms floor
        self.assertTrue(all(v["ok"] for v in bench.compare(self._mk(0.1), self._mk(0.9)).values()))

    def test_compare_scan_must_improve(self):
        full, dev = self._mk(10.0, "SCAN sense"), self._mk(9.0, "SCAN sense")
        self.assertTrue(all(not v["ok"] for v in bench.compare(full, dev).values()))
        dev = self._mk(9.0, "SEARCH sense")
        self.assertTrue(all(v["ok"] for v in bench.compare(full, dev).values()))
        dev = self._mk(11.0, "SEARCH sense")  # no improvement in p95
        self.assertTrue(all(not v["ok"] for v in bench.compare(full, dev).values()))

    def test_compare_requires_nonempty_equal_samples(self):
        for dev in (self._mk(1.0, n=0), self._mk(1.0, n=2)):
            res = bench.compare(self._mk(1.0), dev)
            self.assertTrue(all(not v["ok"] for v in res.values()))
        res = bench.compare(self._mk(1.0, n=0), self._mk(1.0, n=0))
        self.assertTrue(all(not v["ok"] for v in res.values()))
        res = bench.compare(self._mk(1.0), self._mk(1.0))
        self.assertTrue(all(v["ok"] and v["n_full"] == 1 and v["n_device"] == 1 for v in res.values()))

    def test_compare_device_scan_fails(self):
        res = bench.compare(self._mk(1.0, "SEARCH x"), self._mk(1.0, "SCAN x"))
        self.assertTrue(all(not v["ok"] and v["device_scan"] for v in res.values()))
        res = bench.compare(self._mk(1.0, "SEARCH x"), self._mk(1.0, "SEARCH x"))
        self.assertTrue(all(v["ok"] and not v["device_scan"] for v in res.values()))

    def test_bench_pack_p95_comes_from_p95_helper(self):
        from unittest import mock
        with mock.patch.object(bench, "_p95", lambda values: 123.456):
            res = bench.bench_pack(self.db, self.sample, runs=1)
        self.assertTrue(all(c["p95_ms"] == 123.456 for c in res["classes"].values()), res["classes"])


if __name__ == "__main__":
    unittest.main()
