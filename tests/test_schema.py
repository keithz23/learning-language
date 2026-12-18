import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl.schema import create_content_db, create_user_db


class SchemaTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        self.conn = create_content_db(
            self.dir / "content.sqlite", pack_id="p", pack_version="1", fixture=True
        )
        self.addCleanup(self.conn.close)

    def meta(self):
        return dict(self.conn.execute("SELECT key,value FROM schema_meta"))

    def seed_source(self):
        c = self.conn
        c.execute("INSERT INTO source_release VALUES('r','fixture-a','1',NULL,'L','A','h','t')")
        c.execute("INSERT INTO source_record VALUES('sr','r','k',NULL,NULL,NULL)")
        c.execute("INSERT INTO lexeme VALUES('l','ik','en','en-US','w','w','noun','sr')")
        c.execute("INSERT INTO sentence VALUES('s','en-US','hi','sr','source')")

    def test_content_db_records_pack_identity_and_fixture_flag(self):
        m = self.meta()
        self.assertEqual(m["pack_id"], "p")
        self.assertEqual(m["pack_version"], "1")
        self.assertEqual(m["fixture"], "true")
        other = create_content_db(
            self.dir / "b.sqlite", pack_id="q", pack_version="2", fixture=False
        )
        try:
            self.assertEqual(
                dict(other.execute("SELECT key,value FROM schema_meta"))["fixture"], "false"
            )
        finally:
            other.close()

    def test_schema_version_is_2(self):
        self.assertEqual(self.meta()["schema_version"], "2")

    def test_pronunciation_duplicate_rejected(self):
        self.seed_source()
        sql = "INSERT INTO pronunciation VALUES(?,'l',NULL,'en-US','ipa','x','sr')"
        self.conn.execute(sql, ("p1",))
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(sql, ("p2",))

    def test_sentence_translation_duplicate_rejected(self):
        self.seed_source()
        sql = "INSERT INTO sentence_translation VALUES(?,'s','vi','xin chao','sr','source')"
        self.conn.execute(sql, ("t1",))
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute(sql, ("t2",))

    def test_foreign_keys_enforced(self):
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute("INSERT INTO lexeme VALUES('l','ik','en','en-US','w','w',NULL,'nope')")

    def test_language_code_check(self):
        self.seed_source()
        with self.assertRaises(sqlite3.IntegrityError):
            self.conn.execute("INSERT INTO lexeme VALUES('l2','ik2','fr','fr','w','w',NULL,'sr')")

    def test_user_db_created_independently(self):
        u = create_user_db(self.dir / "user.sqlite")
        try:
            tables = {r[0] for r in u.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertIn("schema_meta", tables)
            self.assertNotIn("lexeme", tables)
        finally:
            u.close()


if __name__ == "__main__":
    unittest.main()
