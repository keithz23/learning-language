"""VACUUM compaction of derived device DBs, plus build_pack non-OS error propagation."""
import hashlib
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import etl.device as device
from etl.bench import make_sample, plans
from etl.device import derive_db, derive_device_pack
from etl.pack import PackError
from etl.schema import create_content_db
from etl.sqlite_ro import connect_readonly
from tests.test_device import DERIVED, _insert_all
from tests.test_device_pack import build_full, snapshot

CLUSTER = {"form": "lexeme_id,id", "sense": "lexeme_id,id", "pronunciation": "lexeme_id,id",
           "level_assignment": "lexeme_id,id", "gloss": "sense_id,id"}


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


class VacuumTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = self.tmp / "store"
        pack = build_full(self.store, self.tmp)
        self.fix_full = pack / "content.sqlite"
        self.syn_full = self.tmp / "syn.sqlite"
        con = create_content_db(self.syn_full, pack_id="p", pack_version="1", fixture=True)
        _insert_all(con)
        con.close()

    def derive(self, full, name):
        out = self.tmp / name
        derive_db(full, out, pack_id="p-device", derived_from=DERIVED)
        return out

    def test_compact_stats_and_clustering(self):
        for label, full in (("fixture", self.fix_full), ("synthetic", self.syn_full)):
            dev = self.derive(full, f"{label}.sqlite")
            con = connect_readonly(dev)
            try:
                self.assertEqual(con.execute("PRAGMA freelist_count").fetchone()[0], 0, label)
                names = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                self.assertNotIn("sqlite_stat4", names)
                self.assertGreater(con.execute("SELECT count(*) FROM sqlite_stat1").fetchone()[0], 0)
                self.assertEqual(con.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                for t, order in CLUSTER.items():
                    self.assertEqual(con.execute(f"SELECT id FROM {t} ORDER BY rowid").fetchall(),
                                     con.execute(f"SELECT id FROM {t} ORDER BY {order}").fetchall(),
                                     (label, t))
            finally:
                con.close()
            self.assertEqual(list(self.tmp.glob(dev.name + "-*")), [])

    def test_plans_no_scan(self):
        dev = self.derive(self.fix_full, "d.sqlite")
        sample = make_sample(self.fix_full)
        for name, plan in plans(dev, sample).items():
            self.assertNotIn("SCAN", plan.replace("SCAN lexeme USING", ""), (name, plan))

    def test_byte_identical(self):
        for full in (self.fix_full, self.syn_full):
            a, b = self.derive(full, "a-" + full.name), self.derive(full, "b-" + full.name)
            self.assertEqual(sha(a), sha(b))

    def test_special_chars_out_path(self):
        d = self.tmp / "x #?% y"
        d.mkdir()
        out = d / "o #?%.sqlite"
        derive_db(self.fix_full, out, pack_id="p-device", derived_from=DERIVED)
        self.assertTrue(out.is_file())
        self.assertEqual(list(d.glob("*-journal")), [])

    def _fails_cleanly(self, **patch):
        out = self.tmp / "f.sqlite"
        with mock.patch.multiple(device, **patch):
            with self.assertRaises(ValueError):
                derive_db(self.fix_full, out, pack_id="p-device", derived_from=DERIVED)
        self.assertEqual(list(self.tmp.glob("f.sqlite*")), [])

    def test_failure_after_vacuum_cleans_up(self):
        calls = []
        real = sqlite3.connect

        class Con(sqlite3.Connection):
            def execute(self, sql, *a):
                if sql.strip().upper().startswith("VACUUM"):
                    calls.append(1)
                return super().execute(sql, *a)
        out = self.tmp / "f.sqlite"
        with mock.patch.object(device.sqlite3, "connect", lambda *a, **k: real(*a, factory=Con, **k)), \
                mock.patch.object(device, "_fk_check", return_value=[("t", 1, "p", 0)]):
            with self.assertRaises(ValueError):
                derive_db(self.fix_full, out, pack_id="p-device", derived_from=DERIVED)
        self.assertTrue(calls, "VACUUM must run before the final checks")
        self.assertEqual(list(self.tmp.glob("f.sqlite*")), [])

    def test_bad_integrity_after_vacuum_cleans_up(self):
        self._fails_cleanly(_integrity_check=lambda con: [("bad",)])

    def test_integrity_check_runs_on_vacuumed_file(self):
        seen = []
        real = device._integrity_check

        def spy(con):
            seen.append(con.execute("PRAGMA main.freelist_count").fetchone()[0])
            return real(con)
        with mock.patch.object(device, "_integrity_check", spy):
            self.derive(self.fix_full, "s.sqlite")
        self.assertEqual(seen, [0])

    def test_vacuum_failure_cleans_up(self):
        real = sqlite3.connect

        class Con(sqlite3.Connection):
            def execute(self, sql, *a):
                if sql.strip().upper().startswith("VACUUM"):
                    raise sqlite3.OperationalError("disk full")
                return super().execute(sql, *a)
        out = self.tmp / "v.sqlite"
        with mock.patch.object(device.sqlite3, "connect", lambda *a, **k: real(*a, factory=Con, **k)):
            with self.assertRaises(sqlite3.OperationalError):
                derive_db(self.fix_full, out, pack_id="p-device", derived_from=DERIVED)
        self.assertEqual(list(self.tmp.glob("v.sqlite*")), [])


class PropagationTests(unittest.TestCase):
    def test_typeerror_from_build_pack_propagates(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        store = tmp / "store"
        full = build_full(store, tmp)
        before = snapshot(store)
        leaked0 = set(Path(tempfile.gettempdir()).glob("etl-device-*"))
        with mock.patch("etl.device.build_pack", side_effect=TypeError("x")):
            with self.assertRaises(TypeError):
                derive_device_pack(full, store)
        self.assertEqual(snapshot(store), before)
        self.assertEqual(set(Path(tempfile.gettempdir()).glob("etl-device-*")) - leaked0, set())


if __name__ == "__main__":
    unittest.main()
