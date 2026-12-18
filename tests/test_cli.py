"""Tests for the build CLI (fixture mode on synthetic data; real mode skipped when raw/ is absent)."""
import contextlib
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
from unittest import mock

import etl.cli
from etl.cli import main
from etl.hashing import sha256_file
from etl.load import logical_dump
from etl.pack import validate_pack

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
RAW = ROOT / "raw"
SKIP_REAL = "NOT RUN: raw/ missing"


def run(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = main(argv)
    return code, out.getvalue(), err.getvalue()


def q(db, sql):
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        return con.execute(sql).fetchall()
    finally:
        con.close()


def tree_listing(root):
    return sorted(str(p.relative_to(root)) for p in Path(root).rglob("*"))


class CliCase(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store, self.staging = self.tmp / "store", self.tmp / "staging"

    def fixture_args(self, version="1", store=None, staging=None, extra=()):
        return ["build", "--pack", "fixture", "--store", str(store or self.store),
                "--staging", str(staging or self.staging), "--raw", str(self.tmp / "noraw"),
                "--fixtures", str(FIX), "--pack-version", version, *extra]


class FixtureBuildTests(CliCase):
    def build(self, version="1", **kw):
        code, out, err = run(self.fixture_args(version, **kw))
        self.assertEqual(code, 0, err)
        return self.store / "phase0-fixture" / version if "store" not in kw else None

    def test_fixture_build_produces_valid_pack(self):
        pack = self.build()
        manifest = validate_pack(pack)
        self.assertTrue(manifest["fixture"])
        self.assertEqual(manifest["packId"], "phase0-fixture")
        self.assertEqual(manifest["locales"], ["en", "zh", "vi"])
        self.assertEqual(q(pack / "content.sqlite", "SELECT value FROM schema_meta WHERE key='fixture'"),
                         [("true",)])
        self.assertGreater(q(pack / "content.sqlite", "SELECT count(*) FROM gloss WHERE language='vi'")[0][0], 0)

    def test_fixture_build_twice_logically_equal(self):
        s2 = self.tmp / "store2"
        self.build("1")
        code, _, err = run(self.fixture_args("2", store=s2, staging=self.tmp / "staging2"))
        self.assertEqual(code, 0, err)
        a = logical_dump(self.store / "phase0-fixture/1/content.sqlite")
        b = logical_dump(s2 / "phase0-fixture/2/content.sqlite")
        # pack_version legitimately differs; everything else must be identical
        for d in (a, b):
            d["schema_meta"] = [r for r in d["schema_meta"] if r[0] != "pack_version"]
        self.assertEqual(a, b)

    def test_build_refuses_output_under_raw(self):
        raw = self.tmp / "raw"
        raw.mkdir()
        before = tree_listing(raw)
        for flag in ("--store", "--staging"):
            argv = ["build", "--pack", "fixture", "--raw", str(raw), "--fixtures", str(FIX),
                    "--store", str(self.store), "--staging", str(self.staging)]
            argv[argv.index(flag) + 1] = str(raw / "sub")
            code, _, err = run(argv)
            self.assertEqual(code, 2, flag)
            self.assertIn("raw", err)
        self.assertEqual(tree_listing(raw), before)
        self.assertFalse(self.store.exists())

    def test_staging_reports_reconcile(self):
        self.build()
        for slug in ("fixture-cefrj", "fixture-octanove", "fixture-cedict"):
            d = self.staging / slug / "1"
            rep = json.loads((d / "report.json").read_text(encoding="utf-8"))
            c = rep["counts"]
            self.assertEqual(c["input"], c["imported"] + c["rejected"] + c["duplicate_collapsed"], slug)
            parsed = (d / "parsed.jsonl").read_text(encoding="utf-8").splitlines()
            quar = (d / "quarantine.jsonl").read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(parsed), c["imported"], slug)
            self.assertEqual(len(quar), sum(rep["reasons"].values()), slug)
            for line in parsed + quar:
                json.loads(line)
            self.assertEqual(rep["missingness"], {"vi_glosses": 0, "audio": 0})
        self.assertIn("per_level", json.loads((self.staging / "fixture-cefrj/1/report.json").read_text()))
        self.assertFalse((self.staging / "fixture-synthetic-vi").exists())

    def test_fixture_pack_uses_same_scale_labels_as_real_build(self):
        from etl.cefrj import SCALE_CEFRJ, SCALE_OCTANOVE
        self.assertEqual((SCALE_CEFRJ, SCALE_OCTANOVE), ("CEFR-J", "CEFR-J-Octanove"))
        pack = self.build()
        rows = q(pack / "content.sqlite", "SELECT DISTINCT scale FROM level_assignment ORDER BY 1")
        self.assertEqual(rows, [("CEFR-J",), ("CEFR-J-Octanove",)])
        src = (Path(__file__).resolve().parent.parent / "etl" / "cli.py").read_text(encoding="utf-8")
        self.assertNotIn('scale="', src)

    def test_staging_deterministic(self):
        self.build()
        st2 = self.tmp / "staging2"
        code, _, err = run(self.fixture_args("2", store=self.tmp / "s2", staging=st2))
        self.assertEqual(code, 0, err)
        for slug in ("fixture-cefrj", "fixture-octanove", "fixture-cedict"):
            for name in ("parsed.jsonl", "quarantine.jsonl", "report.json"):
                self.assertEqual((self.staging / slug / "1" / name).read_bytes(),
                                 (st2 / slug / "1" / name).read_bytes())

    def test_attribution_present_in_db(self):
        pack = self.build()
        rows = q(pack / "content.sqlite", "SELECT source_slug,attribution,license,retrieved_at,input_sha256 FROM source_release")
        self.assertEqual({r[0] for r in rows}, {"fixture-cefrj", "fixture-octanove", "fixture-cedict",
                                                "fixture-synthetic-vi"})
        for slug, attr, lic, ret, sha in rows:
            self.assertTrue(attr.strip(), slug)
            self.assertTrue(lic.strip(), slug)
            self.assertEqual(ret, "2026-12-18T00:00:00Z")
        shas = {r[0]: r[4] for r in rows}
        self.assertEqual(shas["fixture-cedict"], sha256_file(FIX / "fixture-cedict_sample.txt"))

    def test_existing_version_refused_store_unchanged(self):
        self.build()
        before = {p: p.read_bytes() for p in self.store.rglob("*") if p.is_file()}
        code, _, err = run(self.fixture_args("1"))
        self.assertEqual(code, 1)
        self.assertIn("already exists", err)
        self.assertEqual({p: p.read_bytes() for p in self.store.rglob("*") if p.is_file()}, before)
        self.assertEqual([p.name for p in self.store.iterdir()], ["phase0-fixture"])

    def test_summary_lines(self):
        code, out, _ = run(self.fixture_args())
        self.assertEqual(code, 0)
        self.assertRegex(out, r"fixture-cedict: input=\d+ imported=\d+ rejected=\d+ duplicate_collapsed=\d+")
        self.assertIn("pack: ", out)

    def test_default_version_is_utc_date(self):
        argv = self.fixture_args()
        i = argv.index("--pack-version")
        del argv[i:i + 2]
        code, _, err = run(argv)
        self.assertEqual(code, 0, err)
        (d,) = (self.store / "phase0-fixture").iterdir()
        self.assertRegex(d.name, r"^\d{8}$")

    def test_usage_error_exit_2(self):
        self.assertEqual(run(["build", "--pack", "bogus"])[0], 2)

    def test_subprocess_exit_code(self):
        argv = [sys.executable, "-m", "etl.cli", *self.fixture_args()]
        p = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        p = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(p.returncode, 1)


class FakeRawTests(CliCase):
    """Real mode against a tiny COPY-built fake raw dir (never the real raw/)."""

    def make_raw(self):
        raw = self.tmp / "raw"
        files = {"cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv": "fixture-cefrj_sample.csv",
                 "cefr-j-octanove-c1c2/1.0/octanove-vocabulary-profile-c1c2-1.0.csv": "fixture-octanove_sample.csv",
                 "cc-cedict/2026-12-17/cedict_1_0_ts_utf-8_mdbg.txt": "fixture-cedict_sample.txt"}
        lines = []
        for rel, src in files.items():
            dst = raw / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(FIX / src, dst)
            lines.append(f"{sha256_file(dst)}  raw/{rel}")
        (raw / "RETRIEVED_AT.txt").write_text("2026-12-18T00:00:00Z\n")
        lines.append(f"{sha256_file(raw / 'RETRIEVED_AT.txt')}  raw/RETRIEVED_AT.txt")
        lines.append(f"{'0' * 64}  raw/SHA256SUMS.txt")  # self line can never match; must be skipped
        (raw / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n")
        self.rawfiles = list(files)
        return raw

    def argv(self, raw):
        return ["build", "--pack", "real", "--store", str(self.store), "--staging", str(self.staging),
                "--raw", str(raw), "--pack-version", "1"]

    def test_fake_raw_builds_real_pack_without_vi(self):
        raw = self.make_raw()
        code, _, err = run(self.argv(raw))
        self.assertEqual(code, 0, err)
        pack = self.store / "phase0-real/1"
        self.assertFalse(validate_pack(pack)["fixture"])
        self.assertEqual(validate_pack(pack)["locales"], ["en", "zh"])
        self.assertEqual(q(pack / "content.sqlite", "SELECT count(*) FROM gloss WHERE language='vi'")[0][0], 0)
        self.assertTrue((self.staging / "cefr-j/1.5/report.json").is_file())
        self.assertTrue((self.staging / "cc-cedict/2026-12-17/report.json").is_file())

    def test_invalid_utf8_input_fails_cleanly_not_quarantined(self):
        raw = self.make_raw()
        for rel in self.rawfiles:
            target = raw / rel
            original = target.read_bytes()
            target.write_bytes(original + b"\xff\xfe bad bytes\n")
            sums = (raw / "SHA256SUMS.txt").read_text()
            old = [ln for ln in sums.splitlines() if ln.endswith("  raw/" + rel)][0]
            (raw / "SHA256SUMS.txt").write_text(sums.replace(old, f"{sha256_file(target)}  raw/{rel}"))
            code, out, err = run(self.argv(raw))
            self.assertEqual(code, 1, rel)
            self.assertTrue(err.startswith("error:"), (rel, err))
            self.assertNotIn("Traceback", err)
            self.assertFalse(self.store.exists(), rel)
            self.assertFalse(self.staging.exists(), rel)
            target.write_bytes(original)
            (raw / "SHA256SUMS.txt").write_text(sums)

    def test_hash_mismatch_aborts_no_pack(self):
        raw = self.make_raw()
        target = raw / self.rawfiles[2]
        target.write_text(target.read_text(encoding="utf-8") + "\n# tampered\n", encoding="utf-8")
        code, _, err = run(self.argv(raw))
        self.assertEqual(code, 1)
        self.assertIn("mismatch", err)
        self.assertFalse(self.store.exists())
        self.assertFalse(self.staging.exists())

    def test_missing_raw_file_aborts(self):
        raw = self.make_raw()
        (raw / self.rawfiles[0]).unlink()
        code, _, err = run(self.argv(raw))
        self.assertEqual(code, 1)
        self.assertIn("missing", err)
        self.assertFalse(self.store.exists())

    def test_reconciliation_failure_aborts_no_pack(self):
        raw = self.make_raw()
        real_parse = etl.cli.parse_cedict

        def bad(path):
            res = real_parse(path)
            res.counts["input"] += 1  # a record vanished
            return res
        with mock.patch("etl.cli.parse_cedict", bad):
            code, _, err = run(self.argv(raw))
        self.assertEqual(code, 1)
        self.assertIn("reconciliation", err)
        self.assertFalse(self.store.exists())

    def test_raw_changed_during_build_removes_pack(self):
        raw = self.make_raw()
        real_build = etl.cli.build_pack
        victim = raw / self.rawfiles[0]

        def tamper(*a, **kw):
            path = real_build(*a, **kw)
            victim.write_text(victim.read_text(encoding="utf-8") + "\n", encoding="utf-8")
            return path
        with mock.patch("etl.cli.build_pack", tamper):
            code, _, err = run(self.argv(raw))
        self.assertEqual(code, 1)
        self.assertIn("mismatch", err)
        self.assertEqual(list(self.store.iterdir()) if self.store.exists() else [], [])
        self.assertFalse(self.staging.exists())

    def _add_sums_line(self, raw, entry):
        outside = self.tmp / "outside.txt"
        outside.write_text("secret\n")
        with open(raw / "SHA256SUMS.txt", "a") as fh:
            fh.write(f"{sha256_file(outside)}  {entry}\n")
        return outside

    def test_sums_path_traversal_rejected_without_opening_outside(self):
        outside_abs = str(self.tmp / "outside.txt")
        for entry in ("raw/../outside.txt", "raw//" + outside_abs.lstrip("/"), "raw/a/../../outside.txt",
                      "raw/./outside.txt", "raw/a\\b.txt", "raw/x\x00y"):
            with self.subTest(entry=entry):
                shutil.rmtree(self.tmp / "raw", ignore_errors=True)
                shutil.rmtree(self.store, ignore_errors=True)
                raw = self.make_raw()
                (self.tmp / "raw/../outside.txt").write_text("secret\n")
                self._add_sums_line(raw, entry)
                opened = []
                real = etl.cli.sha256_file
                with mock.patch("etl.cli.sha256_file", lambda p: (opened.append(Path(p)), real(p))[1]):
                    code, _, err = run(self.argv(raw))
                self.assertEqual(code, 1)
                self.assertIn("unsafe", err)
                self.assertFalse(self.store.exists())
                self.assertFalse([p for p in opened if p.name == "outside.txt"], opened)

    def test_sums_symlink_out_of_raw_rejected(self):
        raw = self.make_raw()
        outside = self._add_sums_line(raw, "raw/link.txt")
        os.symlink(outside, raw / "link.txt")
        opened = []
        real = etl.cli.sha256_file
        with mock.patch("etl.cli.sha256_file", lambda p: (opened.append(Path(p)), real(p))[1]):
            code, _, err = run(self.argv(raw))
        self.assertEqual(code, 1)
        self.assertIn("unsafe", err)
        self.assertIn("raw/link.txt", err)
        self.assertFalse([p for p in opened if p.name in ("link.txt", "outside.txt")], opened)

    def test_wrong_header_exit_1_clean(self):
        raw = self.make_raw()
        csv = raw / self.rawfiles[0]
        text = csv.read_text(encoding="utf-8")
        csv.write_text("wrong,header\n" + text.split("\n", 1)[1], encoding="utf-8")
        lines = []
        for line in (raw / "SHA256SUMS.txt").read_text().splitlines():
            if line.endswith(self.rawfiles[0]):
                line = f"{sha256_file(csv)}  raw/{self.rawfiles[0]}"
            lines.append(line)
        (raw / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n")
        code, _, err = run(self.argv(raw))
        self.assertEqual(code, 1)
        self.assertIn("header mismatch", err)
        self.assertIn("wrong", err)
        self.assertNotIn("Traceback", err)
        self.assertFalse(self.store.exists())
        self.assertFalse(self.staging.exists())


@unittest.skipUnless((RAW / "SHA256SUMS.txt").is_file(), SKIP_REAL)
class RealBuildTests(CliCase):
    def raw_snapshot(self):
        return {str(p): sha256_file(p) for p in sorted(RAW.rglob("*")) if p.is_file()}

    def real_args(self, store, staging, version="1"):
        return ["build", "--pack", "real", "--store", str(store), "--staging", str(staging),
                "--raw", str(RAW), "--pack-version", version]

    def test_real_build_valid_and_raw_unchanged(self):
        before = self.raw_snapshot()
        code, out, err = run(self.real_args(self.store, self.staging))
        self.assertEqual(code, 0, err)
        self.assertEqual(self.raw_snapshot(), before)
        pack = self.store / "phase0-real/1"
        manifest = validate_pack(pack)
        self.assertFalse(manifest["fixture"])
        db = pack / "content.sqlite"
        self.assertEqual(q(db, "SELECT value FROM schema_meta WHERE key='fixture'"), [("false",)])
        self.assertEqual(q(db, "SELECT count(*) FROM gloss WHERE language='vi'"), [(0,)])
        self.assertEqual(q(db, "SELECT count(*) FROM lexeme WHERE language_code='zh'"), [(125595,)])
        for slug, ver in (("cefr-j", "1.5"), ("cefr-j-octanove-c1c2", "1.0"), ("cc-cedict", "2026-12-17")):
            rep = json.loads((self.staging / slug / ver / "report.json").read_text(encoding="utf-8"))
            c = rep["counts"]
            self.assertEqual(c["input"], c["imported"] + c["rejected"] + c["duplicate_collapsed"], slug)
        self.assertIn("pack: ", out)

    def test_real_build_twice_logically_equal(self):
        s2 = self.tmp / "store2"
        for store, staging, v in ((self.store, self.staging, "1"), (s2, self.tmp / "staging2", "2")):
            code, _, err = run(self.real_args(store, staging, v))
            self.assertEqual(code, 0, err)
        a = logical_dump(self.store / "phase0-real/1/content.sqlite")
        b = logical_dump(s2 / "phase0-real/2/content.sqlite")
        for d in (a, b):
            d["schema_meta"] = [r for r in d["schema_meta"] if r[0] != "pack_version"]
        self.assertEqual(a, b)


if __name__ == "__main__":
    unittest.main()
