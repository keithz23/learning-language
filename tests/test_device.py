"""Tests for etl.device: device DDL generation and DB derivation (synthetic fixture pack)."""
import contextlib
import hashlib
import io
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import etl.cli
import etl.device as device
from etl.bench import QUERIES, golden, make_sample
from etl.device import (ADDED_INDEXES, AUDIT_COLUMNS, REMOVED_UNIQUE, derive_db, device_ddl,
                        table_digest)
from etl.schema import CONTENT_SQL, create_content_db
from etl.sqlite_ro import connect_readonly

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
DERIVED = {"packId": "p", "packVersion": "1", "sha256": "a" * 64}
AUTO_TABLES = {"source_release", "lexeme"}  # UNIQUE kept: source_release UNIQUE, lexeme.identity_key


def tables(con):
    return [r[0] for r in con.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]


class DeviceCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        store, staging = cls.tmp / "store", cls.tmp / "staging"
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            code = etl.cli.main(["build", "--pack", "fixture", "--store", str(store),
                                 "--staging", str(staging), "--raw", str(cls.tmp / "noraw"),
                                 "--fixtures", str(FIX)])
        assert code == 0
        cls.full = next(store.glob("*/*/content.sqlite"))
        cls.dev = cls.tmp / "device.sqlite"
        derive_db(cls.full, cls.dev, pack_id="p-device", derived_from=DERIVED)
        cls.fcon = connect_readonly(cls.full)
        cls.dcon = connect_readonly(cls.dev)

    @classmethod
    def tearDownClass(cls):
        cls.fcon.close()
        cls.dcon.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_table_info_equal(self):
        self.assertEqual(tables(self.fcon), tables(self.dcon))
        for t in tables(self.fcon):
            self.assertEqual(self.fcon.execute(f"PRAGMA table_info({t})").fetchall(),
                             self.dcon.execute(f"PRAGMA table_info({t})").fetchall(), t)

    def test_index_set(self):
        names = {r[0] for r in self.dcon.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex_%'")}
        self.assertEqual(names, {"lexeme_lookup", "form_lookup"} | {n for n, _ in ADDED_INDEXES})
        auto = set()
        for t in tables(self.dcon):
            for r in self.dcon.execute(f"PRAGMA index_list({t})"):
                if r[1].startswith("sqlite_autoindex_"):
                    auto.add(t)
        # every table has its PRIMARY KEY autoindex; lexeme.identity_key and source_release UNIQUE add one
        self.assertEqual(auto, {"schema_meta", "source_release", "source_record", "lexeme", "form", "sense",
                                "gloss", "pronunciation", "level_assignment", "sentence",
                                "sentence_translation", "sentence_lexeme", "audio", "grammar_point",
                                "content_redirect"})
        # each table has exactly its PK autoindex, plus one more for lexeme and source_release
        for t in tables(self.dcon):
            n = sum(1 for r in self.dcon.execute(f"PRAGMA index_list({t})")
                    if r[1].startswith("sqlite_autoindex_"))
            self.assertEqual(n, 2 if t in AUTO_TABLES else 1, t)

    def test_digest_equal_except_audit(self):
        for t in tables(self.fcon):
            if t == "schema_meta":
                continue
            ex = ["original_text", "raw_metadata_json"] if t == "source_record" else []
            self.assertEqual(table_digest(self.fcon, t, ex), table_digest(self.dcon, t, ex), t)
            self.assertEqual(self.fcon.execute(f"SELECT count(*) FROM {t}").fetchone(),
                             self.dcon.execute(f"SELECT count(*) FROM {t}").fetchone(), t)

    def test_audit_columns(self):
        self.assertEqual(AUDIT_COLUMNS, {("source_record", "original_text"), ("source_record", "raw_metadata_json")})
        for t, c in (("source_record", "original_text"), ("source_record", "raw_metadata_json")):
            self.assertEqual(self.dcon.execute(f"SELECT count(*) FROM {t} WHERE {c} IS NOT NULL").fetchone()[0], 0)
            self.assertGreater(self.fcon.execute(f"SELECT count(*) FROM {t} WHERE {c} IS NOT NULL").fetchone()[0], 0)

    def test_ids_identical(self):
        for t in ("lexeme", "form", "sense", "gloss", "pronunciation", "source_record"):
            self.assertEqual(self.fcon.execute(f"SELECT id FROM {t} ORDER BY id").fetchall(),
                             self.dcon.execute(f"SELECT id FROM {t} ORDER BY id").fetchall())

    def test_schema_meta(self):
        f = dict(self.fcon.execute("SELECT key,value FROM schema_meta"))
        d = dict(self.dcon.execute("SELECT key,value FROM schema_meta"))
        expected = dict(f, pack_id="p-device", profile="device", derived_from_pack_id="p",
                        derived_from_pack_version="1", derived_from_sha256="a" * 64)
        self.assertEqual(d, expected)

    def test_integrity_and_no_leftover(self):
        self.assertEqual(self.dcon.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
        self.assertEqual(self.dcon.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.assertEqual(sorted(p.name for p in self.dev.parent.glob("device.sqlite*")), ["device.sqlite"])

    def test_analyze_ran(self):
        self.assertGreater(self.dcon.execute("SELECT count(*) FROM sqlite_stat1").fetchone()[0], 0)

    def test_child_order(self):
        rows = self.dcon.execute("SELECT lexeme_id,id FROM form").fetchall()
        self.assertEqual(rows, sorted(rows))
        rows = self.dcon.execute("SELECT sense_id,id FROM gloss").fetchall()
        self.assertEqual(rows, sorted(rows))

    def test_golden_lookups_equal(self):
        sample = make_sample(self.full)
        self.assertEqual(golden(self.full, sample), golden(self.dev, sample))
        self.assertEqual(len({s for s in sample}), len(sample))
        self.assertTrue(all(sample[k] for k in ("headwords", "forms", "lexemes", "senses")))
        self.assertTrue(QUERIES)

    def test_removed_unique_gone_from_schema(self):
        sql = " ".join(r[0] for r in self.dcon.execute("SELECT sql FROM sqlite_master WHERE type='table'"))
        for _, clause in REMOVED_UNIQUE:
            self.assertNotIn(clause, sql)

    def test_idempotent_rederive(self):
        other = self.tmp / "again.sqlite"
        derive_db(self.full, other, pack_id="p-device", derived_from=DERIVED)
        con = connect_readonly(other)
        try:
            for t in tables(con):
                self.assertEqual(table_digest(con, t), table_digest(self.dcon, t), t)
        finally:
            con.close()

    def test_refuses_existing_out(self):
        with self.assertRaises(FileExistsError):
            derive_db(self.full, self.dev, pack_id="p-device", derived_from=DERIVED)

    def test_special_path(self):
        d = self.tmp / "a #b ?c %d"
        d.mkdir()
        out = d / "dev #1 ?x %y.sqlite"
        derive_db(self.full, out, pack_id="p-device", derived_from=DERIVED)
        con = connect_readonly(out)
        try:
            self.assertEqual(table_digest(con, "lexeme"), table_digest(self.fcon, "lexeme"))
        finally:
            con.close()
        self.assertEqual(sorted(p.name for p in d.iterdir()), [out.name])

    def test_digest_detects_dropped_row(self):
        copy = self.tmp / "mut.sqlite"
        shutil.copy(self.dev, copy)
        con = sqlite3.connect(copy)
        con.execute("PRAGMA foreign_keys=OFF")
        con.execute("DELETE FROM form WHERE id=(SELECT id FROM form ORDER BY id LIMIT 1)")
        con.commit()
        con.close()
        con = connect_readonly(copy)
        try:
            self.assertNotEqual(table_digest(con, "form"), table_digest(self.fcon, "form"))
        finally:
            con.close()

    def test_failed_derive_leaves_no_file(self):
        out = self.tmp / "fail.sqlite"
        with mock.patch.object(device, "_copy_tables", side_effect=RuntimeError("boom")):
            with self.assertRaises(RuntimeError):
                derive_db(self.full, out, pack_id="p-device", derived_from=DERIVED)
        self.assertEqual(list(self.tmp.glob("fail.sqlite*")), [])


class DdlTests(unittest.TestCase):
    def test_ddl_shape(self):
        sql = device_ddl()
        for _, clause in REMOVED_UNIQUE:
            self.assertNotIn(clause, sql)
        for name, create in ADDED_INDEXES:
            self.assertIn(create, sql)
            self.assertIn(name, create)
        self.assertEqual(len(REMOVED_UNIQUE), 7)
        self.assertEqual(len(ADDED_INDEXES), 6)
        con = sqlite3.connect(":memory:")
        con.executescript(sql)
        con.close()

    def _patched(self, text):
        return mock.patch.object(device, "_read_content_sql", return_value=text)

    def test_absent_clause_raises_exactly_once(self):
        text = CONTENT_SQL.read_text(encoding="utf-8").replace(
            "UNIQUE(sense_id,language,text,source_record_id)", "UNIQUE(sense_id)")
        with self._patched(text), self.assertRaisesRegex(ValueError, "exactly once"):
            device_ddl()

    def test_duplicate_clause_raises_exactly_once(self):
        clause = "UNIQUE(source_record_id,source_sense_key)"
        text = CONTENT_SQL.read_text(encoding="utf-8")
        self.assertEqual(text.count(clause), 1)
        text = text.replace(f"  {clause}\n", f"  {clause},\n  {clause}\n")
        with self._patched(text), self.assertRaisesRegex(ValueError, "exactly once"):
            device_ddl()


def _insert_all(con):
    ins = lambda sql, *a: con.execute(sql, a)
    ins("INSERT INTO source_release VALUES('r1','s','1','u','L','A','h','2026')")
    ins("INSERT INTO source_record VALUES('sr1','r1','k','loc','ORIG','{\"a\":1}')")
    ins("INSERT INTO lexeme VALUES('lx1','idk','en','en','w','w','n','sr1')")
    ins("INSERT INTO lexeme VALUES('lx2','idk2','en','en','v','v','n','sr1')")
    ins("INSERT INTO form VALUES('f1','lx1','w','w','Latn','en','headword','sr1')")
    ins("INSERT INTO sense VALUES('s1','lx1','sr1','k1','def','en','note')")
    ins("INSERT INTO gloss VALUES('g1','s1','en','gl','sr1','source')")
    ins("INSERT INTO pronunciation VALUES('p1','lx1','s1','en','ipa','x','sr1')")
    ins("INSERT INTO level_assignment VALUES('la1','lx1','cefr','A1','sr1')")
    ins("INSERT INTO sentence VALUES('se1','en','hello','sr1','source')")
    ins("INSERT INTO sentence_translation VALUES('st1','se1','zh-TW','你好','sr1','source')")
    ins("INSERT INTO sentence_lexeme VALUES('se1','lx1')")
    ins("INSERT INTO audio VALUES('a1','a.ogg','h',10,100,'en','L','sr1','se1',NULL)")
    ins("INSERT INTO grammar_point VALUES('gp1','en','t','cefr','A1','d','sr1')")
    ins("INSERT INTO content_redirect VALUES('old','lx2')")
    con.commit()


class AllTablesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.full = self.tmp / "full.sqlite"
        con = create_content_db(self.full, pack_id="p", pack_version="1", fixture=True)
        _insert_all(con)
        con.close()

    def test_every_table_copied(self):
        dev = self.tmp / "dev.sqlite"
        derive_db(self.full, dev, pack_id="p-device", derived_from=DERIVED)
        f, d = connect_readonly(self.full), connect_readonly(dev)
        try:
            names = [t for t in tables(f) if t != "schema_meta"]
            self.assertEqual(len(names), 14)
            for t in names:
                ex = ["original_text", "raw_metadata_json"] if t == "source_record" else []
                self.assertEqual(f.execute(f"SELECT count(*) FROM {t}").fetchone()[0], 1 if t != "lexeme" else 2, t)
                self.assertEqual(d.execute(f"SELECT count(*) FROM {t}").fetchone()[0],
                                 f.execute(f"SELECT count(*) FROM {t}").fetchone()[0], t)
                self.assertEqual(table_digest(f, t, ex), table_digest(d, t, ex), t)
            row = d.execute("SELECT original_text, raw_metadata_json FROM source_record").fetchone()
            self.assertEqual(row, (None, None))
            self.assertEqual(f.execute("SELECT original_text, raw_metadata_json FROM source_record").fetchone(),
                             ("ORIG", '{"a":1}'))
        finally:
            f.close()
            d.close()

    def _gone(self, out):
        self.assertEqual(list(self.tmp.glob(out.name + "*")), [])

    def test_copy_order_guard_missing_table(self):
        order = {k: v for k, v in device._COPY_ORDER.items() if k != "audio"}
        out = self.tmp / "g1.sqlite"
        with mock.patch.object(device, "_COPY_ORDER", order), self.assertRaisesRegex(ValueError, "audio"):
            derive_db(self.full, out, pack_id="x", derived_from=DERIVED)
        self._gone(out)

    def test_copy_order_guard_extra_table(self):
        order = dict(device._COPY_ORDER, bogus_table="id")
        out = self.tmp / "g2.sqlite"
        with mock.patch.object(device, "_COPY_ORDER", order), self.assertRaisesRegex(ValueError, "bogus_table"):
            derive_db(self.full, out, pack_id="x", derived_from=DERIVED)
        self._gone(out)

    def test_foreign_key_check_failure_cleans_up(self):
        real = device._copy_tables

        def bad(con):
            real(con)
            con.execute("INSERT INTO main.gloss VALUES('gx','missing','en','t','sr1','source')")
        out = self.tmp / "fk.sqlite"
        with mock.patch.object(device, "_copy_tables", bad), self.assertRaisesRegex(ValueError, "foreign_key_check"):
            derive_db(self.full, out, pack_id="x", derived_from=DERIVED)
        self._gone(out)

    def test_integrity_check_failure_cleans_up(self):
        out = self.tmp / "ic.sqlite"
        with mock.patch.object(device, "_integrity_check", return_value=[("corrupt",)]), \
                self.assertRaisesRegex(ValueError, "integrity_check"):
            derive_db(self.full, out, pack_id="x", derived_from=DERIVED)
        self._gone(out)

    def test_full_db_untouched(self):
        before = (hashlib.sha256(self.full.read_bytes()).hexdigest(), self.full.stat().st_mtime_ns)
        derive_db(self.full, self.tmp / "dev.sqlite", pack_id="x", derived_from=DERIVED)
        after = (hashlib.sha256(self.full.read_bytes()).hexdigest(), self.full.stat().st_mtime_ns)
        self.assertEqual(before, after)
        self.assertEqual(sorted(p.name for p in self.tmp.glob("full.sqlite*")), ["full.sqlite"])

    def test_attach_is_read_only(self):
        uri = device._full_uri(self.full)
        self.assertIn("mode=ro", uri)
        con = sqlite3.connect(":memory:", uri=True)
        con.execute("ATTACH DATABASE ? AS full", (uri,))
        with self.assertRaises(sqlite3.OperationalError):
            con.execute("DELETE FROM full.lexeme")
        con.close()

    def test_derive_uses_full_uri(self):
        seen = []
        real = device._full_uri
        with mock.patch.object(device, "_full_uri", lambda p: seen.append(real(p)) or seen[-1]):
            derive_db(self.full, self.tmp / "dev.sqlite", pack_id="x", derived_from=DERIVED)
        self.assertEqual(len(seen), 1)

    def test_missing_full_db(self):
        out = self.tmp / "o.sqlite"
        with self.assertRaisesRegex(FileNotFoundError, "full"):
            derive_db(self.tmp / "nope.sqlite", out, pack_id="x", derived_from=DERIVED)
        self._gone(out)


if __name__ == "__main__":
    unittest.main()
