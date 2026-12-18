"""Final fix wave: no sqlite_stat4 in device DBs; build_pack OS errors map to PackError."""
import contextlib
import errno
import io
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import etl.cli
import etl.device as device
from etl.bench import make_sample, plans
from etl.device import derive_db, derive_device_pack
from etl.pack import PackError, validate_pack
from etl.schema import create_content_db
from etl.sqlite_ro import connect_readonly
from tests.test_device import DERIVED, _insert_all
from tests.test_device_pack import build_full, cli, snapshot


def tnames(db):
    con = connect_readonly(db)
    try:
        return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    finally:
        con.close()


class StatTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def check_dev(self, dev):
        names = tnames(dev)
        self.assertNotIn("sqlite_stat4", names)
        self.assertIn("sqlite_stat1", names)
        con = connect_readonly(dev)
        try:
            self.assertGreater(con.execute("SELECT count(*) FROM sqlite_stat1").fetchone()[0], 0)
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
        finally:
            con.close()

    def test_synthetic_14_table(self):
        full = self.tmp / "full.sqlite"
        con = create_content_db(full, pack_id="p", pack_version="1", fixture=True)
        _insert_all(con)
        con.close()
        dev = self.tmp / "dev.sqlite"
        derive_db(full, dev, pack_id="p-device", derived_from=DERIVED)
        self.check_dev(dev)

    def test_fixture_pack_and_plans(self):
        store = self.tmp / "store"
        full = build_full(store, self.tmp)
        dev = derive_device_pack(full, store)
        validate_pack(dev)
        self.check_dev(dev / "content.sqlite")
        sample = make_sample(full / "content.sqlite")
        for name, plan in plans(dev / "content.sqlite", sample).items():
            self.assertNotIn("SCAN", plan.replace("SCAN lexeme USING", ""), (name, plan))

    def test_drop_is_noop_when_absent(self):
        # a build machine without STAT4: ANALYZE creates no sqlite_stat4, so the DROP must not error
        full = self.tmp / "full.sqlite"
        con = create_content_db(full, pack_id="p", pack_version="1", fixture=True)
        _insert_all(con)
        con.close()
        real = sqlite3.connect

        class Con(sqlite3.Connection):
            def execute(self, sql, *a):
                if sql.strip().upper().startswith("ANALYZE"):
                    super().execute("ANALYZE main")
                    super().execute("DROP TABLE IF EXISTS main.sqlite_stat4")  # simulate no-STAT4 machine
                    return super().execute("SELECT 1")
                return super().execute(sql, *a)
        with mock.patch.object(device.sqlite3, "connect", lambda *a, **k: real(*a, factory=Con, **k)):
            dev = self.tmp / "dev.sqlite"
            derive_db(full, dev, pack_id="p-device", derived_from=DERIVED)
        self.check_dev(dev)


class BuildPackErrorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = self.tmp / "store"
        self.full = build_full(self.store, self.tmp)
        self.tempdirs = set(Path(tempfile.gettempdir()).glob("etl-device-*"))

    def leaked(self):
        return set(Path(tempfile.gettempdir()).glob("etl-device-*")) - self.tempdirs

    def test_oserror_from_build_pack(self):
        before = snapshot(self.store)
        err = OSError(errno.ENOSPC, "No space left on device")
        with mock.patch("etl.device.build_pack", side_effect=err):
            with self.assertRaises(PackError) as cm:
                derive_device_pack(self.full, self.store)
        self.assertIn("No space left", str(cm.exception))
        self.assertEqual(snapshot(self.store), before)
        self.assertEqual(self.leaked(), set())

    def test_sqlite_error_from_build_pack(self):
        with mock.patch("etl.device.build_pack", side_effect=sqlite3.OperationalError("locked")):
            with self.assertRaises(PackError):
                derive_device_pack(self.full, self.store)

    def test_copyfile_enospc_real_build_pack(self):
        before = snapshot(self.store)
        with mock.patch("etl.pack.shutil.copyfile", side_effect=OSError(errno.ENOSPC, "No space left")):
            with self.assertRaises(PackError):
                derive_device_pack(self.full, self.store)
        self.assertEqual(snapshot(self.store), before)
        self.assertEqual(self.leaked(), set())

    def test_cli_exit_1(self):
        before = snapshot(self.store)
        with mock.patch("etl.device.build_pack", side_effect=OSError(errno.ENOSPC, "No space left")):
            code, out, err = cli(["derive-device", "--source", str(self.full), "--store", str(self.store)])
        self.assertEqual(code, 1)
        self.assertTrue(err.startswith("error: "), err)
        self.assertNotIn("Traceback", err)
        self.assertEqual(snapshot(self.store), before)


if __name__ == "__main__":
    unittest.main()
