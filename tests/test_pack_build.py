"""Tests for pack build + validation. Fixture DBs are built from SYNTHETIC fixtures."""
import json
import os
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from etl.cedict import parse_cedict
from etl.cefrj import SCALE_CEFRJ, parse_cefrj
from etl.hashing import sha256_file
from etl.load import ReleaseMeta, load_cedict, load_en_levels
from etl.pack import PackError, build_pack, validate_pack
from etl.schema import create_content_db

FIX = Path(__file__).resolve().parent / "fixtures"
CEFRJ_H = ["headword", "pos", "CEFR", "CoreInventory 1", "CoreInventory 2", "Threshold"]


def rel(slug, sha):
    return ReleaseMeta(slug=slug, version="1", url=None, license="TEST",
                       attribution="test", input_sha256=sha, retrieved_at="2026-01-01")


RELEASES = [rel("fixture-cefrj", "a" * 64), rel("fixture-cedict", "c" * 64)]


def make_db(path, fixture=True, pack_id="p", pack_version="1"):
    con = create_content_db(path, pack_id=pack_id, pack_version=pack_version, fixture=fixture)
    try:
        load_en_levels(con, RELEASES[0],
                       parse_cefrj(FIX / "fixture-cefrj_sample.csv", scale=SCALE_CEFRJ, expect_header=CEFRJ_H))
        load_cedict(con, RELEASES[1], parse_cedict(FIX / "fixture-cedict_sample.txt"))
    finally:
        con.close()


class PackBase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.db = self.tmp / "src.sqlite"
        make_db(self.db)
        self.store = self.tmp / "store"
        self.store.mkdir()

    def build(self, **kw):
        """Build a consistent pack (db metadata matches the manifest arguments)."""
        db = self.tmp / f"src-{kw.get('pack_id', 'p')}-{kw.get('pack_version', '1')}.sqlite"
        if not db.exists():
            make_db(db, pack_id=kw.get("pack_id", "p"), pack_version=kw.get("pack_version", "1"))
        self.db = db
        args = dict(pack_id="p", pack_version="1", fixture=True, locales=["en", "zh-TW"], releases=RELEASES)
        args.update(kw)
        return build_pack(self.store, self.db, **args)

    def manifest(self, pack):
        return json.loads((pack / "manifest.json").read_text(encoding="utf-8"))

    def forge(self, pack, sql):
        """Run SQL on the pack's db, then re-hash it in the manifest so only the DB check can object."""
        con = sqlite3.connect(str(pack / "content.sqlite"))
        con.execute("PRAGMA foreign_keys=OFF")
        con.execute(sql)
        con.commit()
        con.close()
        self.reseal(pack)

    def reseal(self, pack):
        m = self.manifest(pack)
        m["artifacts"][0]["sha256"] = sha256_file(pack / "content.sqlite")
        m["artifacts"][0]["bytes"] = (pack / "content.sqlite").stat().st_size
        self.write_manifest(pack, m)

    def write_manifest(self, pack, m):
        (pack / "manifest.json").write_text(json.dumps(m), encoding="utf-8")


class PackBuildTests(PackBase):
    def test_build_then_validate_ok(self):
        pack = self.build()
        self.assertEqual(pack, self.store / "p" / "1")
        m = validate_pack(pack)
        self.assertEqual(m["formatVersion"], 1)
        self.assertEqual(m["schemaVersion"], 2)
        self.assertEqual(m["packId"], "p")
        self.assertIs(m["fixture"], True)
        self.assertEqual(m["locales"], ["en", "zh-TW"])
        self.assertEqual([r["slug"] for r in m["sourceReleases"]], ["fixture-cefrj", "fixture-cedict"])
        art = m["artifacts"][0]
        self.assertEqual(art["path"], "content.sqlite")
        self.assertEqual(art["sha256"], sha256_file(pack / "content.sqlite"))
        self.assertEqual(art["bytes"], (pack / "content.sqlite").stat().st_size)
        self.assertTrue(self.db.exists(), "source db must be copied, not moved")
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["p"])

    def test_manifest_deterministic_format(self):
        pack = self.build()
        text = (pack / "manifest.json").read_text(encoding="utf-8")
        self.assertTrue(text.endswith("\n"))
        self.assertEqual(text, json.dumps(json.loads(text), sort_keys=True, indent=2, ensure_ascii=False) + "\n")

    def test_existing_target_refused(self):
        pack = self.build()
        before = sha256_file(pack / "content.sqlite")
        with self.assertRaises(PackError):
            self.build()
        self.assertEqual(sha256_file(pack / "content.sqlite"), before)
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["p"])

    def test_failed_build_leaves_no_partial_pack(self):
        with self.assertRaises(Exception):
            build_pack(self.store, self.tmp / "missing.sqlite", pack_id="p", pack_version="1",
                       fixture=True, locales=["en"], releases=RELEASES)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_failure_at_rename_leaves_nothing(self):
        with mock.patch("etl.pack.os.rename", side_effect=OSError("boom")):
            with self.assertRaises(OSError):
                self.build()
        self.assertEqual(list(self.store.iterdir()), [])

    def test_failure_at_rename_keeps_existing_pack_id_dir(self):
        self.build(pack_version="0")
        with mock.patch("etl.pack.os.rename", side_effect=OSError("boom")):
            with self.assertRaises(OSError):
                self.build(pack_version="1")
        self.assertEqual(sorted(p.name for p in self.store.iterdir()), ["p"])
        self.assertEqual(sorted(p.name for p in (self.store / "p").iterdir()), ["0"])


class PackValidateTests(PackBase):
    def test_tampered_db_hash_rejected(self):
        pack = self.build()
        with open(pack / "content.sqlite", "r+b") as f:
            f.seek(-1, os.SEEK_END)
            last = f.read(1)
            f.seek(-1, os.SEEK_END)
            f.write(bytes([last[0] ^ 1]))
        with self.assertRaisesRegex(PackError, "sha256"):
            validate_pack(pack)

    def test_wrong_declared_size_rejected(self):
        pack = self.build()
        m = self.manifest(pack)
        m["artifacts"][0]["bytes"] += 1
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "size"):
            validate_pack(pack)

    def test_unsupported_schema_version_rejected(self):
        pack = self.build()
        m = self.manifest(pack)
        m["schemaVersion"] = 99
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "schemaVersion"):
            validate_pack(pack)
        m["schemaVersion"] = 2
        m["formatVersion"] = 2
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "formatVersion"):
            validate_pack(pack)

    def test_path_traversal_artifact_rejected(self):
        pack = self.build()
        outside = self.tmp / "x.sqlite"
        shutil.copy(pack / "content.sqlite", outside)
        for bad in ["../x.sqlite", "../../x.sqlite", str(outside), "sub/../content.sqlite",
                    "a\\b.sqlite", "", "./content.sqlite", "sub/./c.sqlite", "a//b.sqlite"]:
            m = self.manifest(pack)
            m["artifacts"][0]["path"] = bad
            self.write_manifest(pack, m)
            with self.assertRaisesRegex(PackError, "unsafe artifact path", msg=bad):
                validate_pack(pack)

    def test_dot_component_message_names_component(self):
        pack = self.build()
        m = self.manifest(pack)
        m["artifacts"][0]["path"] = "./content.sqlite"
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, r"parent/empty component"):
            validate_pack(pack)

    def test_uppercase_extension_handled_case_insensitively(self):
        pack = self.build()
        (pack / "media").mkdir()
        (pack / "media" / "A.MP3").write_bytes(b"x")
        m = self.manifest(pack)
        m["artifacts"].append({"path": "media/A.MP3", "sha256": sha256_file(pack / "media" / "A.MP3"), "bytes": 1})
        self.write_manifest(pack, m)
        validate_pack(pack)
        (pack / "EVIL.SH").write_bytes(b"x")
        m["artifacts"].append({"path": "EVIL.SH", "sha256": sha256_file(pack / "EVIL.SH"), "bytes": 1})
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "extension"):
            validate_pack(pack)

    def test_declared_bytes_over_max_rejected_even_if_file_small(self):
        pack = self.build()
        size = (pack / "content.sqlite").stat().st_size
        m = self.manifest(pack)
        m["artifacts"][0]["bytes"] = size + 1000
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "exceeds max bytes"):
            validate_pack(pack, max_bytes=size + 10)

    def test_symlink_artifact_rejected(self):
        pack = self.build()
        real = self.tmp / "real.sqlite"
        shutil.move(str(pack / "content.sqlite"), real)
        os.symlink(real, pack / "content.sqlite")
        with self.assertRaisesRegex(PackError, "symlink"):
            validate_pack(pack)

    def test_symlinked_parent_rejected(self):
        pack = self.build()
        real = self.tmp / "realdir"
        real.mkdir()
        shutil.copy(pack / "content.sqlite", real / "c.sqlite")
        os.symlink(real, pack / "media")
        m = self.manifest(pack)
        m["artifacts"].append({"path": "media/c.sqlite", "sha256": sha256_file(real / "c.sqlite"),
                               "bytes": (real / "c.sqlite").stat().st_size})
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "symlink"):
            validate_pack(pack)

    def test_oversized_rejected(self):
        pack = self.build()
        with self.assertRaisesRegex(PackError, "max"):
            validate_pack(pack, max_bytes=100)

    def test_unlisted_file_rejected(self):
        pack = self.build()
        (pack / "evil.bin").write_bytes(b"x")
        with self.assertRaisesRegex(PackError, "unlisted"):
            validate_pack(pack)

    def test_unlisted_file_in_subdirectory_rejected(self):
        pack = self.build()
        (pack / "sub").mkdir()
        (pack / "sub" / "x.sh").write_text("echo", encoding="utf-8")
        with self.assertRaisesRegex(PackError, "unlisted"):
            validate_pack(pack)

    def test_unlisted_empty_directory_rejected(self):
        pack = self.build()
        (pack / "emptydir").mkdir()
        with self.assertRaisesRegex(PackError, "unlisted"):
            validate_pack(pack)

    def test_hidden_dotfile_rejected(self):
        pack = self.build()
        (pack / ".DS_Store").write_bytes(b"x")
        with self.assertRaisesRegex(PackError, "unlisted"):
            validate_pack(pack)

    def test_unlisted_symlink_rejected(self):
        pack = self.build()
        os.symlink("/etc/hosts", pack / "link")
        with self.assertRaisesRegex(PackError, "symlink"):
            validate_pack(pack)

    def test_dangling_symlink_rejected(self):
        pack = self.build()
        os.symlink(self.tmp / "nowhere", pack / "dangling")
        with self.assertRaisesRegex(PackError, "symlink"):
            validate_pack(pack)

    def test_symlinked_manifest_rejected(self):
        pack = self.build()
        real = self.tmp / "real-manifest.json"
        shutil.move(str(pack / "manifest.json"), real)
        os.symlink(real, pack / "manifest.json")
        with self.assertRaisesRegex(PackError, "manifest.*symlink"):
            validate_pack(pack)

    def test_special_file_rejected(self):
        pack = self.build()
        os.mkfifo(pack / "pipe")
        with self.assertRaisesRegex(PackError, "special|unlisted"):
            validate_pack(pack)

    def test_duplicate_artifact_path_rejected(self):
        pack = self.build()
        m = self.manifest(pack)
        m["artifacts"].append(dict(m["artifacts"][0]))
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "duplicate artifact"):
            validate_pack(pack)

    def test_listed_nested_artifact_and_its_directory_allowed(self):
        pack = self.build()
        (pack / "media").mkdir()
        (pack / "media" / "a.mp3").write_bytes(b"x")
        m = self.manifest(pack)
        m["artifacts"].append({"path": "media/a.mp3", "sha256": sha256_file(pack / "media" / "a.mp3"), "bytes": 1})
        self.write_manifest(pack, m)
        validate_pack(pack)

    def test_disallowed_extension_rejected(self):
        pack = self.build()
        (pack / "evil.sh").write_text("echo hi", encoding="utf-8")
        m = self.manifest(pack)
        m["artifacts"].append({"path": "evil.sh", "sha256": sha256_file(pack / "evil.sh"), "bytes": 7})
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "extension"):
            validate_pack(pack)

    def test_fixture_flag_mismatch_rejected(self):
        pack = self.build()
        m = self.manifest(pack)
        m["fixture"] = False
        self.write_manifest(pack, m)
        with self.assertRaisesRegex(PackError, "fixture"):
            validate_pack(pack)

    def test_db_metadata_mismatch_rejected(self):
        for key, word in [("pack_id", "packId"), ("pack_version", "packVersion"),
                          ("schema_version", "schema_version")]:
            pack = self.build(pack_version=f"v-{key}")
            self.forge(pack, f"UPDATE schema_meta SET value='zzz' WHERE key='{key}'")
            with self.assertRaisesRegex(PackError, word):
                validate_pack(pack)

    def test_bad_manifest_forms_rejected(self):
        pack = self.build()
        good = self.manifest(pack)
        (pack / "manifest.json").write_text("{not json", encoding="utf-8")
        with self.assertRaises(PackError):
            validate_pack(pack)
        (pack / "manifest.json").write_text("[]", encoding="utf-8")
        with self.assertRaises(PackError):
            validate_pack(pack)
        (pack / "manifest.json").write_bytes(b"\xff\xfe")
        with self.assertRaises(PackError):
            validate_pack(pack)
        for key in list(good):
            m = dict(good)
            del m[key]
            self.write_manifest(pack, m)
            with self.assertRaisesRegex(PackError, key):
                validate_pack(pack)
        for key, val in [("artifacts", "x"), ("artifacts", ["x"]), ("locales", "en"),
                         ("fixture", "true"), ("sourceReleases", {}), ("packId", 1)]:
            m = dict(good)
            m[key] = val
            self.write_manifest(pack, m)
            with self.assertRaises(PackError, msg=key):
                validate_pack(pack)
        os.remove(pack / "manifest.json")
        with self.assertRaises(PackError):
            validate_pack(pack)

    def test_missing_artifact_file_rejected(self):
        pack = self.build()
        os.remove(pack / "content.sqlite")
        with self.assertRaises(PackError):
            validate_pack(pack)

    def test_fk_violation_rejected(self):
        pack = self.build()
        self.forge(pack, "UPDATE form SET lexeme_id='dangling' WHERE rowid=(SELECT min(rowid) FROM form)")
        with self.assertRaisesRegex(PackError, "foreign"):
            validate_pack(pack)

    def test_not_a_sqlite_file_rejected(self):
        pack = self.build()
        (pack / "content.sqlite").write_bytes(b"this is not sqlite" * 100)
        self.reseal(pack)
        with self.assertRaises(PackError):
            validate_pack(pack)

    def test_build_refuses_inconsistent_db(self):
        # build self-validates: a db whose metadata disagrees with the arguments is never published
        with self.assertRaisesRegex(PackError, "packId"):
            build_pack(self.store, self.db, pack_id="other", pack_version="1", fixture=True,
                       locales=["en"], releases=RELEASES)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_validate_does_not_modify_pack(self):
        pack = self.build()
        before = sha256_file(pack / "content.sqlite")
        validate_pack(pack)
        self.assertEqual(sha256_file(pack / "content.sqlite"), before)
        self.assertEqual(sorted(p.name for p in pack.iterdir()), ["content.sqlite", "manifest.json"])


BAD_NAMES = ["../x", "a/b", "/abs/path", ".tmp-x", "..", ".", "", "  ", "a\\b", "a\x00b", "../../x",
             ".hidden", "-lead", "a b"]


class PackNameSafetyTests(PackBase):
    def test_build_rejects_unsafe_names_and_creates_nothing(self):
        parent = self.tmp / "parent"
        parent.mkdir()
        store = parent / "store"  # deliberately not created
        for bad in BAD_NAMES:
            for field in ("pack_id", "pack_version"):
                kw = dict(pack_id="p", pack_version="1", fixture=True, locales=["en"], releases=RELEASES)
                kw[field] = bad
                with self.assertRaises(PackError, msg=f"{field}={bad!r}"):
                    build_pack(store, self.db, **kw)
                self.assertEqual(sorted(p.name for p in parent.iterdir()), [], msg=f"{field}={bad!r}")
                self.assertEqual(sorted(p.name for p in self.tmp.iterdir()),
                                 sorted(["parent", "src.sqlite", "store"]), msg=f"{field}={bad!r}")
        self.assertEqual(list(self.store.iterdir()), [])

    def test_build_rejection_leaves_existing_store_untouched(self):
        for bad in BAD_NAMES:
            with self.assertRaises(PackError):
                build_pack(self.store, self.db, pack_id=bad, pack_version="1", fixture=True,
                           locales=["en"], releases=RELEASES)
            with self.assertRaises(PackError):
                build_pack(self.store, self.db, pack_id="p", pack_version=bad, fixture=True,
                           locales=["en"], releases=RELEASES)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_validate_rejects_unsafe_manifest_names(self):
        pack = self.build()
        for bad in BAD_NAMES:
            for key in ("packId", "packVersion"):
                # make the DB agree with the manifest so only the name check can object
                col = "pack_id" if key == "packId" else "pack_version"
                con = sqlite3.connect(str(pack / "content.sqlite"))
                con.execute("UPDATE schema_meta SET value=? WHERE key=?", (bad, col))
                con.commit()
                con.close()
                self.reseal(pack)
                m = self.manifest(pack)
                m[key] = bad
                self.write_manifest(pack, m)
                with self.assertRaises(PackError, msg=f"{key}={bad!r}"):
                    validate_pack(pack)
                # restore for the next iteration
                con = sqlite3.connect(str(pack / "content.sqlite"))
                con.execute("UPDATE schema_meta SET value=? WHERE key=?",
                            ("p" if key == "packId" else "1", col))
                con.commit()
                con.close()
                self.reseal(pack)
                m = self.manifest(pack)
                m[key] = "p" if key == "packId" else "1"
                self.write_manifest(pack, m)

    def test_good_names_still_work(self):
        for pid, ver in [("phase0-fixture", "20261218"), ("phase0-real", "1.0.0"), ("p_1", "v2")]:
            pack = self.build(pack_id=pid, pack_version=ver)
            self.assertEqual(pack, self.store / pid / ver)
            validate_pack(pack)


if __name__ == "__main__":
    unittest.main()
