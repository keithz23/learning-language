"""Task 3: device packs - derive_device_pack, validate_pack device rules, derive-device CLI."""
import contextlib
import hashlib
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import etl.cli
from etl.device import derive_device_pack, expected_device_index_names
from etl.hashing import sha256_file
from etl.load import logical_dump
from etl.pack import PackError, activate_pack, build_pack, current_pack, rollback, validate_pack
from etl.resolve import Resolution, resolve_ref
from etl.schema import create_user_db
from tests.helpers import FIX, REL, StoreCase, lexeme_id, make_content_db

ROOT = Path(__file__).resolve().parent.parent


def cli(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = etl.cli.main(argv)
    return code, out.getvalue(), err.getvalue()


def snapshot(root):
    """Every path under root with file content hashes (byte-identical check)."""
    out = {}
    for p in sorted(Path(root).rglob("*")):
        rel = str(p.relative_to(root))
        out[rel] = hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else "<dir>"
    return out


def build_full(store, tmp, version="1"):
    code, _, err = cli(["build", "--pack", "fixture", "--store", str(store), "--staging",
                        str(Path(tmp) / "staging"), "--raw", str(Path(tmp) / "noraw"),
                        "--fixtures", str(FIX), "--pack-version", version])
    assert code == 0, err
    return Path(store) / "phase0-fixture" / version


def rewrite(pack, db_fn=None, manifest_fn=None):
    """Mutate a pack's db/manifest and keep artifact hash+size consistent (so only our rules can fail)."""
    db = pack / "content.sqlite"
    if db_fn:
        con = sqlite3.connect(db)
        try:
            db_fn(con)
            con.commit()
        finally:
            con.close()
    m = json.loads((pack / "manifest.json").read_text(encoding="utf-8"))
    m["artifacts"][0]["sha256"] = sha256_file(db)
    m["artifacts"][0]["bytes"] = db.stat().st_size
    if manifest_fn:
        manifest_fn(m)
    (pack / "manifest.json").write_text(json.dumps(m, sort_keys=True, indent=2) + "\n", encoding="utf-8")


class DeviceStoreCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = self.tmp / "store"
        self.full = build_full(self.store, self.tmp)


class DerivePackTests(DeviceStoreCase):
    def test_derive_valid_and_manifest(self):
        dev = derive_device_pack(self.full, self.store)
        fm = json.loads((self.full / "manifest.json").read_text(encoding="utf-8"))
        m = validate_pack(dev)
        self.assertEqual(dev, self.store / "phase0-fixture-device" / fm["packVersion"])
        self.assertEqual(m["packId"], "phase0-fixture-device")
        self.assertEqual(m["profile"], "device")
        self.assertEqual(m["derivedFrom"], {"packId": "phase0-fixture", "packVersion": fm["packVersion"],
                                            "sha256": fm["artifacts"][0]["sha256"]})
        self.assertIs(m["fixture"], True)
        for k in ("locales", "sourceReleases", "schemaVersion", "formatVersion", "packVersion"):
            self.assertEqual(m[k], fm[k], k)
        self.assertNotIn("profile", fm)
        self.assertEqual(sorted(p.name for p in self.store.iterdir() if p.name.startswith(".tmp")), [])

    def test_full_pack_untouched(self):
        before = snapshot(self.full)
        derive_device_pack(self.full, self.store)
        self.assertEqual(snapshot(self.full), before)

    def test_expected_index_names(self):
        self.assertIn("lexeme_lookup", expected_device_index_names())
        self.assertIn("gloss_by_sense", expected_device_index_names())


class RefusalTests(DeviceStoreCase):
    def assertRefusedUntouched(self, src, store=None, msg=None):
        store = store or self.store
        before = snapshot(store)
        with self.assertRaises(PackError) as cm:
            derive_device_pack(src, store)
        if msg:
            self.assertIn(msg, str(cm.exception))
        self.assertEqual(snapshot(store), before)

    def test_from_device_pack(self):
        dev = derive_device_pack(self.full, self.store)
        self.assertRefusedUntouched(dev, msg="already a device pack")

    def test_tampered_full_pack(self):
        with open(self.full / "content.sqlite", "ab") as f:
            f.write(b"x")
        self.assertRefusedUntouched(self.full)

    def test_existing_target(self):
        derive_device_pack(self.full, self.store)
        self.assertRefusedUntouched(self.full, msg="already exists")

    def test_unwritable_failure_leaves_no_temp(self):
        # source DB passes pack validation but derive fails inside (ValueError -> PackError)
        from unittest import mock
        before = snapshot(self.store)
        with mock.patch("etl.device.derive_db", side_effect=ValueError("boom")):
            with self.assertRaises(PackError) as cm:
                derive_device_pack(self.full, self.store)
        self.assertIn("boom", str(cm.exception))
        self.assertEqual(snapshot(self.store), before)

    def test_temp_db_removed_and_outside_store(self):
        from unittest import mock
        seen = {}
        import etl.device as d
        real = d.derive_db

        def spy(full_db, out_db, **kw):
            seen["out"] = Path(out_db)
            return real(full_db, out_db, **kw)
        with mock.patch("etl.device.derive_db", side_effect=spy):
            derive_device_pack(self.full, self.store)
        self.assertFalse(seen["out"].resolve().is_relative_to(self.store.resolve()))
        self.assertFalse(seen["out"].exists())
        self.assertFalse(seen["out"].parent.exists())


class StoreGuardTests(DeviceStoreCase):
    def assertSourceIntact(self, before):
        self.assertEqual(snapshot(self.full), before)
        validate_pack(self.full)

    def refuse(self, store, msg=None):
        before = snapshot(self.full)
        with self.assertRaises(PackError) as cm:
            derive_device_pack(self.full, store)
        if msg:
            self.assertIn(msg, str(cm.exception))
        self.assertSourceIntact(before)

    def test_store_equals_source(self):
        self.refuse(self.full)

    def test_store_inside_source(self):
        self.refuse(self.full / "sub")

    def test_store_via_dotdot(self):
        self.refuse(self.full / ".." / self.full.name / "x")

    def test_store_via_symlink(self):
        link = self.tmp / "link"
        os.symlink(self.full, link)
        self.refuse(link)

    def test_target_resolves_inside_source(self):
        # store whose <packId>-device/<version> target is a symlink back into the source
        store = self.tmp / "st2"
        store.mkdir()
        os.symlink(self.full, store / "phase0-fixture-device")
        self.refuse(store)

    def test_store_is_file(self):
        f = self.tmp / "afile"
        f.write_text("x")
        self.refuse(f)
        self.assertEqual(f.read_text(), "x")

    def test_cli_exit_1(self):
        before = snapshot(self.full)
        code, out, err = cli(["derive-device", "--source", str(self.full), "--store", str(self.full)])
        self.assertEqual(code, 1)
        self.assertTrue(err.startswith("error: "), err)
        self.assertNotIn("Traceback", err)
        self.assertSourceIntact(before)


class SqliteErrorMappingTests(DeviceStoreCase):
    def test_full_pack_missing_table(self):
        src = self.tmp / "work" / "phase0-fixture" / self.full.name
        shutil.copytree(self.full, src)
        rewrite(src, lambda c: c.execute("DROP TABLE sentence_translation"))
        validate_pack(src)  # full-pack validation does not check the table set
        before = snapshot(self.store)
        with self.assertRaises(PackError) as cm:
            derive_device_pack(src, self.store)
        self.assertIn("sentence_translation", str(cm.exception))
        self.assertEqual(snapshot(self.store), before)

    def test_oserror_mapped(self):
        from unittest import mock
        with mock.patch("etl.device.derive_db", side_effect=OSError("disk")):
            with self.assertRaises(PackError):
                derive_device_pack(self.full, self.store)


class ValidateDeviceRulesTests(DeviceStoreCase):
    def setUp(self):
        super().setUp()
        self.good = derive_device_pack(self.full, self.store)
        self.copy = self.tmp / "work" / "phase0-fixture-device" / self.good.name
        shutil.copytree(self.good, self.copy)
        validate_pack(self.copy)  # sanity: the copy is valid

    def fails(self, db_fn=None, manifest_fn=None, msg=None):
        rewrite(self.copy, db_fn, manifest_fn)
        with self.assertRaises(PackError) as cm:
            validate_pack(self.copy)
        if msg:
            self.assertIn(msg, str(cm.exception))

    def test_leftover_original_text(self):
        self.fails(lambda c: c.execute("UPDATE source_record SET original_text='x' WHERE id=(SELECT min(id) FROM source_record)"),
                   msg="original_text")

    def test_leftover_raw_metadata(self):
        self.fails(lambda c: c.execute("UPDATE source_record SET raw_metadata_json='{}' WHERE id=(SELECT min(id) FROM source_record)"),
                   msg="raw_metadata_json")

    def test_missing_index(self):
        self.fails(lambda c: c.execute("DROP INDEX gloss_by_sense"), msg="index")

    def test_extra_index(self):
        self.fails(lambda c: c.execute("CREATE INDEX extra_idx ON form(text)"), msg="index")

    def test_extra_unique_autoindex(self):
        def add_unique(c):
            c.execute("CREATE UNIQUE INDEX u1 ON gloss(sense_id,language,text,source_record_id)")
        self.fails(add_unique, msg="index")

    def test_wrong_profile_value(self):
        self.fails(manifest_fn=lambda m: m.update(profile="phone"), msg="profile")

    def test_profile_not_string(self):
        self.fails(manifest_fn=lambda m: m.update(profile=["device"]), msg="profile")

    def test_derived_from_missing(self):
        self.fails(manifest_fn=lambda m: m.pop("derivedFrom"), msg="derivedFrom")

    def test_derived_from_tampered_sha(self):
        self.fails(manifest_fn=lambda m: m["derivedFrom"].update(sha256="b" * 64), msg="derived_from_sha256")

    def test_derived_from_bad_hex(self):
        self.fails(manifest_fn=lambda m: m["derivedFrom"].update(sha256="zz"), msg="sha256")

    def test_derived_from_not_dict(self):
        self.fails(manifest_fn=lambda m: m.update(derivedFrom="x"), msg="derivedFrom")

    def test_derived_from_non_string_member(self):
        self.fails(manifest_fn=lambda m: m["derivedFrom"].update(packVersion=1), msg="derivedFrom")

    def test_schema_meta_mismatch(self):
        self.fails(lambda c: c.execute("UPDATE schema_meta SET value='other' WHERE key='derived_from_pack_id'"),
                   msg="derived_from_pack_id")

    def test_schema_meta_profile_missing(self):
        self.fails(lambda c: c.execute("DELETE FROM schema_meta WHERE key='profile'"), msg="profile")

    def test_packid_without_device_suffix(self):
        def both(c):
            c.execute("UPDATE schema_meta SET value='phase0-fixture-x' WHERE key='pack_id'")
        self.fails(both, lambda m: m.update(packId="phase0-fixture-x"), msg="-device")

    def test_derived_from_without_profile(self):
        # manifest loses profile but keeps derivedFrom; schema_meta loses profile too so the
        # meta-side rules ("schema_meta has a profile but manifest has none") cannot fire first.
        self.fails(lambda c: c.execute("DELETE FROM schema_meta WHERE key='profile'"),
                   lambda m: m.pop("profile"), msg="derivedFrom is only allowed with profile")

    def test_derived_from_extra_key(self):
        self.fails(manifest_fn=lambda m: m["derivedFrom"].update(extra="x"), msg="derivedFrom")

    def test_inline_unique_readded(self):
        def rebuild(c):
            c.execute("PRAGMA foreign_keys=OFF")
            sql = c.execute("SELECT sql FROM sqlite_master WHERE name='content_redirect'").fetchone()[0]
            c.execute("ALTER TABLE content_redirect RENAME TO cr_old")
            c.execute(sql.rstrip()[:-1].rstrip() + ",\n  UNIQUE(new_id,old_id)\n)")
            c.execute("INSERT INTO content_redirect SELECT * FROM cr_old")
            c.execute("DROP TABLE cr_old")
        self.fails(rebuild, msg="unique-constraint")

    def test_swapped_index_definition_same_name(self):
        def swap(c):
            c.execute("DROP INDEX gloss_by_sense")
            c.execute("CREATE INDEX gloss_by_sense ON gloss(text)")
        self.fails(swap, msg="gloss_by_sense")

    def test_index_on_wrong_table(self):
        def swap(c):
            c.execute("DROP INDEX form_by_lexeme")
            c.execute("CREATE INDEX form_by_lexeme ON sense(source_record_id)")
        self.fails(swap, msg="form_by_lexeme")

    def test_partial_index(self):
        def swap(c):
            c.execute("DROP INDEX gloss_by_sense")
            c.execute("CREATE INDEX gloss_by_sense ON gloss(sense_id) WHERE sense_id IS NOT NULL")
        self.fails(swap, msg="gloss_by_sense")

    def test_view(self):
        self.fails(lambda c: c.execute("CREATE VIEW v1 AS SELECT 1"), msg="view")

    def test_trigger(self):
        self.fails(lambda c: c.execute(
            "CREATE TRIGGER t1 AFTER INSERT ON gloss BEGIN SELECT 1; END"), msg="trigger")

    def test_extra_table(self):
        self.fails(lambda c: c.execute("CREATE TABLE extra_t(a)"), msg="table")

    def test_extra_schema_meta_key(self):
        self.fails(lambda c: c.execute("INSERT INTO schema_meta(key,value) VALUES('zzz','1')"),
                   msg="schema_meta")

    def test_table_info_changed(self):
        self.fails(lambda c: c.execute("ALTER TABLE gloss ADD COLUMN extra_col TEXT"), msg="table_info")

    def test_full_pack_with_schema_meta_profile_refused(self):
        full_copy = self.tmp / "work" / "phase0-fixture" / self.full.name
        shutil.copytree(self.full, full_copy)
        rewrite(full_copy, lambda c: c.execute("INSERT INTO schema_meta(key,value) VALUES('profile','device')"))
        with self.assertRaises(PackError) as cm:
            validate_pack(full_copy)
        self.assertIn("profile", str(cm.exception))

    def test_full_pack_validates_unchanged(self):
        validate_pack(self.full)

    def test_fixture_flag_mismatch(self):
        self.fails(lambda c: c.execute("UPDATE schema_meta SET value='false' WHERE key='fixture'"),
                   lambda m: None, msg="fixture")


class DeviceActivationTests(DeviceStoreCase):
    def test_activate_roundtrip_and_reactivate(self):
        dev = derive_device_pack(self.full, self.store)
        activate_pack(self.store, dev)
        self.assertEqual(current_pack(self.store), dev)
        activate_pack(self.store, dev)  # re-activation: whole-manifest comparison must hold
        self.assertEqual(current_pack(self.store), dev)
        con = sqlite3.connect(f"file:{dev / 'content.sqlite'}?mode=ro", uri=True)
        try:
            lid = con.execute("SELECT id FROM lexeme LIMIT 1").fetchone()[0]
        finally:
            con.close()
        self.assertEqual(resolve_ref(current_pack(self.store) / "content.sqlite", lid),
                         Resolution("active", lid))

    def test_activate_into_other_store(self):
        dev = derive_device_pack(self.full, self.store)
        other = self.tmp / "other"
        other.mkdir()
        activate_pack(other, dev)
        self.assertEqual(current_pack(other), other / dev.parent.name / dev.name)


class DeviceUserDataSurvivalTests(StoreCase):
    """The Phase 0 user-data scenario with a device pack as the replacement pack."""

    def test_user_data_survives_device_replacement(self):
        incoming = self.tmp / "incoming"
        incoming.mkdir()
        userdir = self.tmp / "userdata"
        userdir.mkdir()
        user_db = userdir / "user.sqlite"
        v1 = self.build("1", where=incoming)
        db1 = v1 / "content.sqlite"
        removed, redirected_old, kept = (lexeme_id(db1, x) for x in ("學習", "愛", "綠"))
        snap = json.dumps({"lemma": "學習", "gloss": "to learn"}, ensure_ascii=False)
        con = create_user_db(user_db)
        con.execute("INSERT INTO saved_word VALUES('sw1',?,'zh',?,'learning','2026-01-01T00:00:00Z')",
                    (removed, snap))
        con.execute("INSERT INTO saved_word VALUES('sw2',?,'zh','{}','new','2026-01-01T00:00:00Z')",
                    (redirected_old,))
        con.execute("INSERT INTO saved_word VALUES('sw3',?,'zh','{}','new','2026-01-01T00:00:00Z')", (kept,))
        con.commit()
        con.close()
        bytes_before = user_db.read_bytes()
        dump_before = logical_dump(user_db)

        lines = (FIX / "fixture-cedict_sample.txt").read_text(encoding="utf-8").splitlines(True)
        v2_txt = self.work / "v2_cedict.txt"
        v2_txt.write_text("".join(l for l in lines if not l.startswith(("學習 ", "愛 "))), encoding="utf-8")
        probe = self.work / "probe.sqlite"
        make_content_db(probe, FIX / "fixture-cedict_sample.txt")
        new_target = lexeme_id(probe, "字典")
        v2_db = self.work / "src-2.sqlite"
        make_content_db(v2_db, v2_txt, pack_version="2", redirects=[(redirected_old, new_target)])
        v2_full = build_pack(incoming, v2_db, pack_id="p", pack_version="2", fixture=True,
                             locales=["en", "zh-TW"], releases=[REL])
        v2_dev = derive_device_pack(v2_full, incoming)

        activate_pack(self.store, v1)
        r = lambda ref: resolve_ref(current_pack(self.store) / "content.sqlite", ref)
        self.assertEqual(r(removed), Resolution("active", removed))
        activate_pack(self.store, v2_dev)
        self.assertEqual(current_pack(self.store).parent.name, "p-device")
        self.assertEqual(r(removed), Resolution("unavailable", None))
        self.assertEqual(r(redirected_old), Resolution("redirected", new_target))
        self.assertEqual(r(kept), Resolution("active", kept))
        rollback(self.store)
        self.assertEqual(r(removed), Resolution("active", removed))
        rollback(self.store)
        self.assertEqual(user_db.read_bytes(), bytes_before)
        self.assertEqual(logical_dump(user_db), dump_before)


class DeriveCliTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def test_success_output(self):
        store = self.tmp / "store"
        full = build_full(store, self.tmp)
        code, out, err = cli(["derive-device", "--source", str(full), "--store", str(store)])
        self.assertEqual((code, err), (0, ""))
        dev = store / "phase0-fixture-device" / full.name
        self.assertIn(f"device pack: {dev}", out)
        f, d = (full / "content.sqlite").stat().st_size, (dev / "content.sqlite").stat().st_size
        self.assertIn(f"size: full={f} device={d} saved={(f - d) / f * 100:.1f}%", out)
        validate_pack(dev)

    def test_special_chars_in_store_path(self):
        store = self.tmp / "st #?% x" / "store"
        full = build_full(store, self.tmp)
        code, out, err = cli(["derive-device", "--source", str(full), "--store", str(store)])
        self.assertEqual((code, err), (0, ""))
        self.assertTrue((store / "phase0-fixture-device" / full.name / "content.sqlite").is_file())

    def test_store_under_raw_exit_2(self):
        store = self.tmp / "store"
        full = build_full(store, self.tmp)
        code, out, err = cli(["derive-device", "--source", str(full), "--store",
                              str(ROOT / "raw" / "zzz-nope"), "--raw", str(ROOT / "raw")])
        self.assertEqual(code, 2)
        self.assertIn("usage error", err)
        self.assertFalse((ROOT / "raw" / "zzz-nope").exists())

    def test_missing_args_exit_2(self):
        code, _, _ = cli(["derive-device"])
        self.assertEqual(code, 2)

    def test_pack_error_exit_1_no_traceback(self):
        store = self.tmp / "store"
        full = build_full(store, self.tmp)
        cli(["derive-device", "--source", str(full), "--store", str(store)])
        before = snapshot(store)
        code, out, err = cli(["derive-device", "--source", str(full), "--store", str(store)])
        self.assertEqual(code, 1)
        self.assertTrue(err.startswith("error: "), err)
        self.assertNotIn("Traceback", err)
        self.assertEqual(snapshot(store), before)

    def test_missing_source_exit_1(self):
        code, _, err = cli(["derive-device", "--source", str(self.tmp / "nope"), "--store",
                            str(self.tmp / "store")])
        self.assertEqual(code, 1)
        self.assertTrue(err.startswith("error: "), err)

    def test_subprocess_no_traceback(self):
        p = subprocess.run([sys.executable, "-m", "etl.cli", "derive-device", "--source",
                            str(self.tmp / "nope"), "--store", str(self.tmp / "s")],
                           cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(p.returncode, 1)
        self.assertNotIn("Traceback", p.stderr)


if __name__ == "__main__":
    unittest.main()
