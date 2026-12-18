"""Read-only opens must work when the path contains URI-special characters."""
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl.load import logical_dump
from etl.pack import activate_pack, build_pack, validate_pack
from etl.resolve import Resolution, resolve_ref
from tests.helpers import FIX, REL, make_content_db

ODD = ["a#b c", "a?b", "a%20b", "a%b", "x y#?%z"]


class OddPathTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def each(self):
        for name in ODD:
            d = self.tmp / name
            d.mkdir()
            yield name, d

    def test_resolve_ref(self):
        for name, d in self.each():
            db = d / "c.sqlite"
            make_content_db(db, FIX / "fixture-cedict_sample.txt")
            con = sqlite3.connect(db)
            lid = con.execute("SELECT id FROM lexeme LIMIT 1").fetchone()[0]
            con.close()
            self.assertEqual(resolve_ref(db, lid), Resolution("active", lid), name)

    def test_logical_dump(self):
        for name, d in self.each():
            db = d / "c.sqlite"
            make_content_db(db, FIX / "fixture-cedict_sample.txt")
            self.assertIn("lexeme", logical_dump(db), name)

    def test_validate_pack_and_activate(self):
        for name, d in self.each():
            store = d / "store"
            store.mkdir()
            db = d / "c.sqlite"
            make_content_db(db, FIX / "fixture-cedict_sample.txt")
            pack = build_pack(store, db, pack_id="p", pack_version="1", fixture=True,
                              locales=["en"], releases=[REL])
            self.assertEqual(validate_pack(pack)["packId"], "p", name)
            activate_pack(store, pack)


if __name__ == "__main__":
    unittest.main()
