"""Real-data acceptance gates for the light device profile (see the 2026-12-18 device design).

Runs against the real full pack (read-only) and a device pack derived once per class into a temp store.
"""
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import bench
from etl.device import derive_db, derive_device_pack, expected_device_index_names, expected_device_schema, table_digest
from etl.hashing import sha256_file
from etl.pack import activate_pack, current_pack, validate_pack
from etl.resolve import resolve_ref
from etl.schema import create_user_db
from etl.sqlite_ro import connect_readonly

ROOT = Path(__file__).resolve().parent.parent
REAL_ROOT = ROOT / "processed" / "phase0-real"
AUDIT = (("source_record", "original_text"), ("source_record", "raw_metadata_json"))
EXPECTED_COUNTS = {"lexeme": 135352, "form": 213707, "sense": 199606, "gloss": 199606,
                   "pronunciation": 251190, "level_assignment": 9853, "source_record": 135448,
                   "source_release": 3}
ID_TABLES = ("lexeme", "sense", "gloss", "form", "pronunciation")


PINNED = "20261218"  # EXPECTED_COUNTS describe this immutable Phase 0.1 pack; the OEWN-enriched 20261219 pack is covered by test_oewn_real


def _find_full_pack():
    d = REAL_ROOT / PINNED
    return d if (d / "manifest.json").is_file() else None


def _ro_rows(db, sql, *a):
    con = connect_readonly(db)
    try:
        return con.execute(sql, a).fetchall()
    finally:
        con.close()


def _tables(db):
    return [r[0] for r in _ro_rows(db, "SELECT name FROM sqlite_master WHERE type='table' "
                                       "AND name NOT LIKE 'sqlite_%' ORDER BY name")]


class RealDeviceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.full_dir = _find_full_pack()
        if cls.full_dir is None:
            raise unittest.SkipTest("NOT RUN: processed/phase0-real missing")
        cls.full = cls.full_dir / "content.sqlite"
        cls.manifest = json.loads((cls.full_dir / "manifest.json").read_text(encoding="utf-8"))
        cls.sha_before = sha256_file(cls.full)
        cls.tmp = Path(tempfile.mkdtemp(prefix="device-real-"))
        cls.addClassCleanup(shutil.rmtree, cls.tmp, ignore_errors=True)
        cls.store = cls.tmp / "store"
        cls.device_dir = derive_device_pack(cls.full_dir, cls.store)
        cls.device = cls.device_dir / "content.sqlite"
        cls.tables = _tables(cls.full)
        cls.sample1 = bench.make_sample(cls.full, seed=1)

    # (1) rows, digests, ids, audit columns
    def test_gate1_counts_digests_ids_audit(self):
        self.assertEqual(self.tables, _tables(self.device))
        mf = dict(_ro_rows(self.full, "SELECT key,value FROM schema_meta"))
        md = dict(_ro_rows(self.device, "SELECT key,value FROM schema_meta"))
        self.assertEqual(md.pop("profile"), "device")
        for k in ("derived_from_pack_id", "derived_from_pack_version", "derived_from_sha256"):
            md.pop(k)
        mf.pop("pack_id"), md.pop("pack_id")
        self.assertEqual(mf, md)
        for t in self.tables:
            if t == "schema_meta":
                continue  # differs by design (profile / derived_from keys), checked above
            nf = _ro_rows(self.full, f'SELECT COUNT(*) FROM "{t}"')[0][0]
            nd = _ro_rows(self.device, f'SELECT COUNT(*) FROM "{t}"')[0][0]
            self.assertEqual(nf, nd, f"{t}: full={nf} device={nd}")
            if t in EXPECTED_COUNTS:
                self.assertEqual(nf, EXPECTED_COUNTS[t], f"{t} count")
            elif t != "schema_meta":
                self.assertEqual(nf, 0, f"{t} expected empty")
        for t in self.tables:
            if t == "schema_meta":
                continue  # differs by design (profile / derived_from keys)
            excl = tuple(c for tt, c in AUDIT if tt == t)
            cf, cd = connect_readonly(self.full), connect_readonly(self.device)
            try:
                self.assertEqual(table_digest(cf, t, excl), table_digest(cd, t, excl), f"digest {t}")
            finally:
                cf.close()
                cd.close()
        for t in ID_TABLES:
            sf = {r[0] for r in _ro_rows(self.full, f"SELECT id FROM {t}")}
            sd = {r[0] for r in _ro_rows(self.device, f"SELECT id FROM {t}")}
            self.assertEqual(sf, sd, f"{t} id sets differ")
        for _, col in AUDIT:
            q = f"SELECT COUNT(*) FROM source_record WHERE {col} IS NOT NULL"
            nf, nd = _ro_rows(self.full, q)[0][0], _ro_rows(self.device, q)[0][0]
            self.assertGreater(nf, 0, f"{col}: full non-NULL count {nf}")
            self.assertEqual(nd, 0, f"{col}: device non-NULL count {nd}")

    # (2) schema, validation, indexes, stats
    def test_gate2_schema_validation_indexes_stats(self):
        for t in self.tables:
            self.assertEqual(_ro_rows(self.full, f'PRAGMA table_info("{t}")'),
                             _ro_rows(self.device, f'PRAGMA table_info("{t}")'), f"table_info {t}")
        validate_pack(self.device_dir)
        exp = expected_device_schema()
        got = {n: (t, " ".join((q or "").split())) for n, t, q in _ro_rows(
            self.device, "SELECT name,tbl_name,sql FROM sqlite_master WHERE type='index' "
                         "AND name NOT LIKE 'sqlite_autoindex_%'")}
        self.assertEqual(exp["indexes"], got)
        self.assertEqual(set(got), expected_device_index_names())
        stat = _ro_rows(self.device, "SELECT COUNT(*) FROM sqlite_stat1")[0][0]
        self.assertGreater(stat, 0)
        free = _ro_rows(self.device, "PRAGMA freelist_count")[0][0]
        self.assertEqual(free, 0, f"device DB has {free} free pages (VACUUM missing?)")

    # (3) integrity
    def test_gate3_integrity_and_fk(self):
        self.assertEqual(_ro_rows(self.device, "PRAGMA integrity_check"), [("ok",)])
        self.assertEqual(_ro_rows(self.device, "PRAGMA foreign_key_check"), [])

    # (4) golden equality and plans
    def test_gate4_golden_and_plans(self):
        for seed in (1, 2):
            sample = self.sample1 if seed == 1 else bench.make_sample(self.full, seed=seed)
            gf, gd = bench.golden(self.full, sample), bench.golden(self.device, sample)
            for name in bench.QUERIES:
                self.assertTrue(any(rows for _, rows in gf[name]), f"seed {seed}: {name} golden empty")
                self.assertEqual(gf[name], gd[name], f"seed {seed}: {name} differs")
        pl = bench.plans(self.device, self.sample1)
        self.assertEqual(set(pl), set(bench.QUERIES))
        for name, plan in pl.items():
            self.assertNotIn("SCAN", plan, f"{name}: {plan}")

    # (5) performance
    def test_gate5_performance(self):
        bf = bench.bench_pack(self.full, self.sample1)
        bd = bench.bench_pack(self.device, self.sample1)
        res = bench.compare(bf, bd)
        msg = json.dumps(res, indent=1)
        for name, r in res.items():
            self.assertTrue(r["ok"], f"{name}: {msg}")
        for name in ("senses_of_lexeme", "pinyin_search"):
            self.assertNotIn("SCAN", bd["plans"][name], name)
            self.assertLessEqual(res[name]["device_p95"], res[name]["full_p95"], f"{name}: {msg}")

    # (6) language invariants
    def test_gate6_language_invariants(self):
        for db in (self.full, self.device):
            n = lambda q, *a: _ro_rows(db, q, *a)[0][0]
            self.assertEqual(n("SELECT COUNT(*) FROM lexeme WHERE language_code='zh'"), 125595)
            self.assertEqual(n("SELECT COUNT(*) FROM lexeme WHERE language_code='en'"), 9757)
            self.assertEqual(n("SELECT COUNT(*) FROM lexeme l WHERE language_code='zh' AND NOT EXISTS "
                               "(SELECT 1 FROM form f WHERE f.lexeme_id=l.id AND f.script='Hant')"), 0)
        q = "SELECT id,language_code,locale,lemma FROM lexeme ORDER BY id"
        cf, cd = connect_readonly(self.full), connect_readonly(self.device)
        try:
            for a, b in zip(cf.execute(q), cd.execute(q), strict=True):
                self.assertEqual(a, b)
        finally:
            cf.close()
            cd.close()
        for lemma, n in (("行", 3), ("執著", 2)):
            q = "SELECT * FROM lexeme WHERE lemma=? ORDER BY id"
            rf, rd = _ro_rows(self.full, q, lemma), _ro_rows(self.device, q, lemma)
            self.assertEqual(len(rf), n, lemma)
            self.assertEqual(rf, rd, lemma)

    # (7) user compatibility
    def test_gate7_user_compat(self):
        refs = []
        for lang, n in (("en", 2), ("zh", 3)):
            refs += [(lang, r[0], r[1]) for r in _ro_rows(
                self.full, "SELECT id,lemma FROM lexeme WHERE language_code=? ORDER BY id LIMIT ? OFFSET 100",
                lang, n)]
        self.assertEqual(len(refs), 5)
        userdir = self.tmp / "userdata"
        userdir.mkdir()
        user_db = userdir / "user.sqlite"
        con = create_user_db(user_db)
        for i, (lang, lid, lemma) in enumerate(refs):
            con.execute("INSERT INTO saved_word VALUES(?,?,?,?,'new','2026-01-01T00:00:00Z')",
                        (f"sw{i}", lid, lang, json.dumps({"lemma": lemma}, ensure_ascii=False)))
        con.commit()
        con.close()
        before = user_db.read_bytes()
        store = self.tmp / "store-activate"
        store.mkdir()
        activate_pack(store, self.device_dir)
        active_db = current_pack(store) / "content.sqlite"
        for lang, lid, lemma in refs:
            r = resolve_ref(active_db, lid)
            self.assertEqual((r.status, r.lexeme_id), ("active", lid))
            self.assertEqual(_ro_rows(active_db, "SELECT lemma FROM lexeme WHERE id=?", lid), [(lemma,)])
            self.assertEqual(_ro_rows(self.full, "SELECT lemma FROM lexeme WHERE id=?", lid), [(lemma,)])
        self.assertEqual(user_db.read_bytes(), before)

    # (8) determinism and full pack untouched
    def test_gate8_determinism_and_full_unchanged(self):
        second = self.tmp / "second.sqlite"
        info = json.loads((self.device_dir / "manifest.json").read_text(encoding="utf-8"))["derivedFrom"]
        derive_db(self.full, second, pack_id=self.manifest["packId"] + "-device", derived_from=info)
        for t in self.tables:
            c1, c2 = connect_readonly(self.device), connect_readonly(second)
            try:
                self.assertEqual(table_digest(c1, t), table_digest(c2, t), f"nondeterministic {t}")
            finally:
                c1.close()
                c2.close()
        now = sha256_file(self.full)
        manifest_sha = next(a["sha256"] for a in self.manifest["artifacts"] if a["path"] == "content.sqlite")
        self.assertEqual(now, self.sha_before)
        self.assertEqual(now, manifest_sha)
        self.assertEqual(info["sha256"], manifest_sha)

    # (9) size
    def test_gate9_size(self):
        sf, sd = self.full.stat().st_size, self.device.stat().st_size
        pct = 100.0 * (sf - sd) / sf
        self.assertGreaterEqual(pct, 15.0, f"full={sf} bytes device={sd} bytes reduction={pct:.2f}% (need >=15%)")


if __name__ == "__main__":
    unittest.main()
