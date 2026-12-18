"""Shared helpers for activation / user-data tests (synthetic fixtures only)."""
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl.cedict import parse_cedict
from etl.load import ReleaseMeta, load_cedict
from etl.pack import build_pack
from etl.schema import create_content_db

FIX = Path(__file__).resolve().parent / "fixtures"
REL = ReleaseMeta(slug="fixture-cedict", version="1", url=None, license="TEST",
                  attribution="test", input_sha256="c" * 64, retrieved_at="2026-01-01")


def make_content_db(path, cedict_path, pack_id="p", pack_version="1", redirects=()):
    con = create_content_db(path, pack_id=pack_id, pack_version=pack_version, fixture=True)
    try:
        load_cedict(con, REL, parse_cedict(cedict_path))
        con.commit()
        for old, new in redirects:
            con.execute("INSERT INTO content_redirect(old_id,new_id) VALUES(?,?)", (old, new))
        con.commit()
    finally:
        con.close()


def lexeme_id(db, lemma):
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        rows = con.execute("SELECT id FROM lexeme WHERE lemma=?", (lemma,)).fetchall()
    finally:
        con.close()
    assert len(rows) == 1, (lemma, rows)
    return rows[0][0]


class StoreCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = self.tmp / "store"
        self.store.mkdir()
        self.work = self.tmp / "work"
        self.work.mkdir()

    def build(self, version, cedict=None, redirects=(), where=None):
        db = self.work / f"src-{version}.sqlite"
        make_content_db(db, cedict or FIX / "fixture-cedict_sample.txt", pack_version=version,
                        redirects=redirects)
        self.last_db = db
        return build_pack(where or self.store, db, pack_id="p", pack_version=version, fixture=True,
                          locales=["en", "zh-TW"], releases=[REL])
