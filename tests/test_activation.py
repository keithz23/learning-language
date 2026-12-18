import json
import os
import shutil
import sqlite3
import unittest
from unittest import mock

from etl.hashing import sha256_file
from etl.pack import PackError, activate_pack, current_pack, rollback
from etl.resolve import Resolution, resolve_ref
from tests.helpers import StoreCase, make_content_db, FIX, lexeme_id


def tree_hashes(root):
    return {str(p.relative_to(root)): sha256_file(p) for p in sorted(root.rglob("*")) if p.is_file()}


class ActivationTests(StoreCase):
    def setUp(self):
        super().setUp()
        self.src = self.tmp / "incoming"
        self.src.mkdir()
        self.v1 = self.build("1", where=self.src)
        self.v2 = self.build("2", where=self.src)

    def cur(self):
        return json.loads((self.store / "current.json").read_text(encoding="utf-8"))

    def test_activate_switches_current(self):
        self.assertIsNone(current_pack(self.store))
        activate_pack(self.store, self.v1)
        self.assertEqual(current_pack(self.store), self.store / "p" / "1")
        self.assertEqual(self.cur(), {"active": "p/1", "previous": None})
        activate_pack(self.store, self.v2)
        self.assertEqual(self.cur(), {"active": "p/2", "previous": "p/1"})
        self.assertEqual(current_pack(self.store), self.store / "p" / "2")
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["current.json", "p"])

    def test_activate_invalid_pack_keeps_previous(self):
        activate_pack(self.store, self.v1)
        before = (self.store / "current.json").read_bytes()
        with open(self.v2 / "content.sqlite", "r+b") as f:
            f.seek(-1, os.SEEK_END)
            b = f.read(1)
            f.seek(-1, os.SEEK_END)
            f.write(bytes([b[0] ^ 0xFF]))
        with self.assertRaises(PackError):
            activate_pack(self.store, self.v2)
        self.assertEqual((self.store / "current.json").read_bytes(), before)
        self.assertEqual(current_pack(self.store), self.store / "p" / "1")
        self.assertFalse((self.store / "p" / "2").exists())
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["current.json", "p"])

    def test_reactivate_same_id_version_different_content_refused(self):
        activate_pack(self.store, self.v1)
        before_tree = tree_hashes(self.store)
        before_cur = (self.store / "current.json").read_bytes()
        other = self.tmp / "other"
        other.mkdir()
        db = self.work / "other.sqlite"
        make_content_db(db, FIX / "fixture-cedict_case.txt", pack_version="1")
        from etl.pack import build_pack
        from tests.helpers import REL
        evil = build_pack(other, db, pack_id="p", pack_version="1", fixture=True,
                          locales=["en", "zh-TW"], releases=[REL])
        with self.assertRaisesRegex(PackError, "differs"):
            activate_pack(self.store, evil)
        self.assertEqual(tree_hashes(self.store), before_tree)
        self.assertEqual((self.store / "current.json").read_bytes(), before_cur)
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["current.json", "p"])

    def test_reactivate_same_content_other_manifest_field_refused(self):
        activate_pack(self.store, self.v1)
        before_tree = tree_hashes(self.store)
        # a copy of v1's content under v1's id/version but with a different locales field
        clone = self.tmp / "clone"
        shutil.copytree(self.v1, clone)
        mm = json.loads((clone / "manifest.json").read_text(encoding="utf-8"))
        mm["locales"] = ["xx"]
        (clone / "manifest.json").write_text(json.dumps(mm), encoding="utf-8")
        with self.assertRaisesRegex(PackError, "differs"):
            activate_pack(self.store, clone)
        self.assertEqual(tree_hashes(self.store), before_tree)

    def test_reactivate_same_version_is_idempotent(self):
        activate_pack(self.store, self.v1)
        activate_pack(self.store, self.v2)
        before = tree_hashes(self.store / "p" / "2")
        activate_pack(self.store, self.v2)
        self.assertEqual(self.cur(), {"active": "p/2", "previous": "p/1"})
        self.assertEqual(tree_hashes(self.store / "p" / "2"), before)
        activate_pack(self.store, self.v1)  # back to an already-installed older version
        self.assertEqual(self.cur(), {"active": "p/1", "previous": "p/2"})
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["current.json", "p"])

    def test_reactivate_existing_target_not_touched(self):
        activate_pack(self.store, self.v1)
        target = self.store / "p" / "1"
        before = tree_hashes(target)
        mt = (target / "content.sqlite").stat().st_mtime_ns
        activate_pack(self.store, self.v1)
        self.assertEqual(tree_hashes(target), before)
        self.assertEqual((target / "content.sqlite").stat().st_mtime_ns, mt)

    def test_existing_corrupt_target_fails_and_is_kept(self):
        activate_pack(self.store, self.v1)
        activate_pack(self.store, self.v2)
        target = self.store / "p" / "1"
        with open(target / "content.sqlite", "r+b") as f:
            f.write(b"X")
        snapshot = tree_hashes(target)
        before = (self.store / "current.json").read_bytes()
        with self.assertRaises(PackError):
            activate_pack(self.store, self.v1)
        self.assertEqual((self.store / "current.json").read_bytes(), before)
        self.assertEqual(tree_hashes(target), snapshot)
        self.assertEqual([p.name for p in self.store.iterdir() if p.name.startswith(".staging")], [])

    def test_rollback_restores_previous(self):
        activate_pack(self.store, self.v1)
        activate_pack(self.store, self.v2)
        rollback(self.store)
        self.assertEqual(self.cur(), {"active": "p/1", "previous": "p/2"})
        self.assertEqual(current_pack(self.store), self.store / "p" / "1")
        rollback(self.store)
        self.assertEqual(self.cur(), {"active": "p/2", "previous": "p/1"})

    def test_rollback_without_previous(self):
        with self.assertRaises(PackError):
            rollback(self.store)
        activate_pack(self.store, self.v1)
        before = (self.store / "current.json").read_bytes()
        with self.assertRaises(PackError):
            rollback(self.store)
        self.assertEqual((self.store / "current.json").read_bytes(), before)

    def test_rollback_previous_missing_or_invalid(self):
        activate_pack(self.store, self.v1)
        activate_pack(self.store, self.v2)
        before = (self.store / "current.json").read_bytes()
        (self.store / "p" / "1" / "manifest.json").write_text("{}")
        with self.assertRaises(PackError):
            rollback(self.store)
        shutil.rmtree(self.store / "p" / "1")
        with self.assertRaises(PackError):
            rollback(self.store)
        self.assertEqual((self.store / "current.json").read_bytes(), before)

    def test_activate_does_not_modify_source_pack_dir(self):
        before = tree_hashes(self.v1)
        names = sorted(p.name for p in self.v1.iterdir())
        activate_pack(self.store, self.v1)
        self.assertEqual(tree_hashes(self.v1), before)
        self.assertEqual(sorted(p.name for p in self.v1.iterdir()), names)

    def test_stale_staging_swept_and_tmp_ignored(self):
        (self.store / ".staging-dead").mkdir()
        (self.store / ".staging-dead" / "x").write_text("x")
        (self.store / ".tmp-keep").mkdir()
        activate_pack(self.store, self.v1)
        self.assertFalse((self.store / ".staging-dead").exists())
        self.assertTrue((self.store / ".tmp-keep").exists())

    def test_corrupt_current_json(self):
        for text in ("{not json", "[]", '{"active": 3, "previous": null}', '{"previous": null}'):
            (self.store / "current.json").write_text(text)
            with self.assertRaises(PackError):
                current_pack(self.store)
            with self.assertRaises(PackError):
                rollback(self.store)
        (self.store / "current.json").write_bytes(b"\xff\xfe")
        with self.assertRaises(PackError):
            current_pack(self.store)

    def test_unsafe_names_in_current_json(self):
        activate_pack(self.store, self.v1)
        for active in ("../p/1", "p/../1", "/etc/passwd", "p/1/x", "p", ".tmp-x/1", "p\\1", "p/.hidden", "p/..", "./1", "p/."):
            (self.store / "current.json").write_text(json.dumps({"active": active, "previous": None}))
            with self.assertRaises(PackError, msg=active):
                current_pack(self.store)
        (self.store / "current.json").write_text(json.dumps({"active": "p/1", "previous": "../x/1"}))
        with self.assertRaises(PackError):
            rollback(self.store)
        with self.assertRaises(PackError):
            activate_pack(self.store, self.v2)

    def test_copy_corrupted_in_staging_is_rejected(self):
        real = shutil.copytree

        def corrupting(src, dst, **kw):
            out = real(src, dst, **kw)
            with open(os.path.join(dst, "content.sqlite"), "r+b") as f:
                f.write(b"X")
            return out

        with mock.patch("etl.pack.shutil.copytree", side_effect=corrupting):
            with self.assertRaises(PackError):
                activate_pack(self.store, self.v1)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_current_json_replace_failure_keeps_old(self):
        activate_pack(self.store, self.v1)
        before = (self.store / "current.json").read_bytes()
        with mock.patch("etl.pack.os.replace", side_effect=OSError("boom")):
            with self.assertRaises(OSError):
                activate_pack(self.store, self.v2)
        self.assertEqual((self.store / "current.json").read_bytes(), before)
        self.assertEqual([p.name for p in self.store.iterdir() if p.name.startswith((".staging", ".tmp"))], [])

    def test_current_pack_dir_missing(self):
        activate_pack(self.store, self.v1)
        shutil.rmtree(self.store / "p" / "1")
        with self.assertRaises(PackError):
            current_pack(self.store)

    def test_symlinked_pack_dir_rejected(self):
        link = self.tmp / "link"
        os.symlink(self.v1, link)
        with self.assertRaises(PackError):
            activate_pack(self.store, link)
        activate_pack(self.store, self.v1)
        # symlinked installed target
        shutil.rmtree(self.store / "p" / "1")
        os.symlink(self.v1, self.store / "p" / "1")
        with self.assertRaises(PackError):
            current_pack(self.store)
        with self.assertRaises(PackError):
            activate_pack(self.store, self.v1)

    def test_symlink_inside_pack_refused_and_nothing_installed(self):
        os.symlink("/etc/hosts", self.v2 / "evil")  # strict contents: a symlink is never accepted
        with self.assertRaisesRegex(PackError, "symlink"):
            activate_pack(self.store, self.v2)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_manifest_unsafe_names_rejected(self):
        m = json.loads((self.v1 / "manifest.json").read_text())
        m["packId"] = "../evil"
        (self.v1 / "manifest.json").write_text(json.dumps(m))
        with self.assertRaises(PackError):
            activate_pack(self.store, self.v1)
        self.assertEqual(list(self.store.iterdir()), [])


class ResolveTests(StoreCase):
    def make(self, redirects_fn):
        db = self.work / "r.sqlite"
        make_content_db(db, FIX / "fixture-cedict_sample.txt")
        a, b, c = (lexeme_id(db, x) for x in ("字典", "愛", "綠"))
        con = sqlite3.connect(db)
        con.execute("PRAGMA foreign_keys=OFF")
        for old, new in redirects_fn(a, b, c):
            con.execute("INSERT INTO content_redirect(old_id,new_id) VALUES(?,?)", (old, new))
        con.commit()
        con.close()
        return db, a, b, c

    def test_active_redirected_unavailable(self):
        db, a, b, c = self.make(lambda a, b, c: [("old1", a)])
        self.assertEqual(resolve_ref(db, a), Resolution("active", a))
        self.assertEqual(resolve_ref(db, "old1"), Resolution("redirected", a))
        self.assertEqual(resolve_ref(db, "nope"), Resolution("unavailable", None))
        self.assertEqual(resolve_ref(db, "' OR 1=1 --"), Resolution("unavailable", None))

    def test_redirect_chain(self):
        db, a, b, c = self.make(lambda a, b, c: [("x1", "x2"), ("x2", c)])
        self.assertEqual(resolve_ref(db, "x1"), Resolution("redirected", c))

    def test_redirect_cycle_and_dangling(self):
        db, a, b, c = self.make(lambda a, b, c: [("y1", "y2"), ("y2", "y1"), ("z1", "gone")])
        self.assertEqual(resolve_ref(db, "y1"), Resolution("unavailable", None))
        self.assertEqual(resolve_ref(db, "z1"), Resolution("unavailable", None))

    def test_redirect_too_long(self):
        chain = [(f"h{i}", f"h{i+1}") for i in range(12)]
        db, a, b, c = self.make(lambda a, b, c: chain + [("h12", c)])
        self.assertEqual(resolve_ref(db, "h0"), Resolution("unavailable", None))
        self.assertEqual(resolve_ref(db, "h5"), Resolution("redirected", c))

    def test_read_only(self):
        db, a, *_ = self.make(lambda a, b, c: [])
        before = sha256_file(db)
        resolve_ref(db, a)
        self.assertEqual(sha256_file(db), before)
        with self.assertRaises(sqlite3.Error):
            resolve_ref(self.work / "missing.sqlite", a)


if __name__ == "__main__":
    unittest.main()
