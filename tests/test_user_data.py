import json
import os
import sqlite3
import unittest
from pathlib import Path

from etl.hashing import sha256_file
from etl.load import logical_dump
from etl.pack import activate_pack, current_pack, rollback
from etl.resolve import Resolution, resolve_ref
from etl.schema import create_user_db
from tests.helpers import FIX, StoreCase, lexeme_id, make_content_db


class UserDataSurvivalTests(StoreCase):
    def setUp(self):
        super().setUp()
        self.incoming = self.tmp / "incoming"
        self.incoming.mkdir()
        self.userdir = self.tmp / "userdata"  # deliberately NOT inside the store
        self.userdir.mkdir()
        self.user_db = self.userdir / "user.sqlite"

    def _write_v2_cedict(self):
        lines = (FIX / "fixture-cedict_sample.txt").read_text(encoding="utf-8").splitlines(True)
        kept = [l for l in lines if not l.startswith(("學習 ", "愛 "))]
        p = self.work / "v2_cedict.txt"
        p.write_text("".join(kept), encoding="utf-8")
        return p

    def test_user_data_survives_pack_replacement(self):
        v1 = self.build("1", where=self.incoming)
        db1 = v1 / "content.sqlite"
        removed, redirected_old, kept = (lexeme_id(db1, x) for x in ("學習", "愛", "綠"))
        snap = json.dumps({"lemma": "學習", "gloss": "to learn"}, ensure_ascii=False)
        con = create_user_db(self.user_db)
        con.execute("INSERT INTO saved_word VALUES('sw1',?,'zh',?,'learning','2026-01-01T00:00:00Z')",
                    (removed, snap))
        con.execute("INSERT INTO saved_word VALUES('sw2',?,'zh','{}','new','2026-01-01T00:00:00Z')",
                    (redirected_old,))
        con.execute("INSERT INTO saved_word VALUES('sw3',?,'zh','{}','new','2026-01-01T00:00:00Z')", (kept,))
        con.execute("INSERT INTO card VALUES('c1','sw1','zh',?,'f','b','2026-02-01T00:00:00Z','fsrs-1','{}',"
                    "'2026-01-01T00:00:00Z',0)", (removed,))
        for rid, rating in (("r1", 3), ("r2", 4)):
            con.execute("INSERT INTO review_log VALUES(?,'c1','2026-01-02T00:00:00Z',?,'fsrs-1','{}','{}')",
                        (rid, rating))
        con.commit()
        con.close()
        sha_before = sha256_file(self.user_db)
        dump_before = logical_dump(self.user_db)
        stat_before = os.stat(self.user_db)
        bytes_before = self.user_db.read_bytes()

        # v2: removes 學習, drops 愛 but redirects its old id to 字典's id
        make_v2 = self.work / "src-2.sqlite"
        db_probe = self.work / "probe.sqlite"
        make_content_db(db_probe, FIX / "fixture-cedict_sample.txt")
        new_target = lexeme_id(db_probe, "字典")
        make_content_db(make_v2, self._write_v2_cedict(), pack_version="2",
                        redirects=[(redirected_old, new_target)])
        from etl.pack import build_pack
        from tests.helpers import REL
        v2 = build_pack(self.incoming, make_v2, pack_id="p", pack_version="2", fixture=True,
                        locales=["en", "zh-TW"], releases=[REL])

        activate_pack(self.store, v1)
        r = lambda ref: resolve_ref(current_pack(self.store) / "content.sqlite", ref)
        self.assertEqual(r(removed), Resolution("active", removed))
        activate_pack(self.store, v2)
        self.assertEqual(r(removed), Resolution("unavailable", None))
        self.assertEqual(r(redirected_old), Resolution("redirected", new_target))
        self.assertEqual(r(kept), Resolution("active", kept))
        rollback(self.store)
        self.assertEqual(r(removed), Resolution("active", removed))
        rollback(self.store)

        self.assertEqual(sha256_file(self.user_db), sha_before)
        self.assertEqual(logical_dump(self.user_db), dump_before)
        con = sqlite3.connect(f"file:{self.user_db}?mode=ro", uri=True)
        try:
            self.assertEqual(json.loads(con.execute(
                "SELECT snapshot_json FROM saved_word WHERE content_ref=?", (removed,)).fetchone()[0]),
                {"lemma": "學習", "gloss": "to learn"})
            self.assertEqual([x[0] for x in con.execute("SELECT id FROM card")], ["c1"])
            self.assertEqual([x[0] for x in con.execute("SELECT id FROM review_log ORDER BY id")], ["r1", "r2"])
        finally:
            con.close()
        self.assertEqual(self.user_db.read_bytes(), bytes_before)
        self.assertEqual(os.stat(self.user_db).st_mtime_ns, stat_before.st_mtime_ns)

    def test_user_db_untouched_after_pack_replacement(self):
        """Bytes and mtime of a user DB kept outside the store are unchanged after activate/rollback/resolve."""
        con = create_user_db(self.user_db)
        con.commit()
        con.close()
        b, m = self.user_db.read_bytes(), os.stat(self.user_db).st_mtime_ns
        v1 = self.build("1", where=self.incoming)
        v2 = self.build("2", where=self.incoming)
        activate_pack(self.store, v1)
        activate_pack(self.store, v2)
        rollback(self.store)
        resolve_ref(current_pack(self.store) / "content.sqlite", "x")
        self.assertEqual(self.user_db.read_bytes(), b)
        self.assertEqual(os.stat(self.user_db).st_mtime_ns, m)
        self.assertEqual(sorted(p.name for p in self.userdir.iterdir()), ["user.sqlite"])


if __name__ == "__main__":
    unittest.main()
