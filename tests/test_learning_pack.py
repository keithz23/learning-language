"""Slice B tests: learning pack schema, builder and validator.

All fixture data is SYNTHETIC (tests/fixtures/fixture-cefrj_topics.csv, labels like 'tester').
Real-data tests read raw/ and processed/ and are skipped with NOT RUN when those are absent.
"""
import copy
import hashlib
import json
import os
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import learning, topics
from etl.cefrj import SCALE_CEFRJ, parse_cefrj
from etl.cli import CEFRJ_H, _sources_real, main
from etl.identity import en_identity_key, stable_id
from etl.load import ReleaseMeta, load_en_levels
from etl.pack import PackError, build_pack, validate_pack
from etl.schema import create_content_db

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "fixture-cefrj_topics.csv"
MAP = ROOT / "taxonomy" / "topic_map.csv"
RAW = ROOT / "raw"
REAL_DICT = ROOT / "processed" / "phase0-real-device" / "20261218"
REL = ReleaseMeta(slug="fixture-cefrj", version="1", url=None, license="TEST", attribution="test",
                  input_sha256="d" * 64, retrieved_at="2026-01-01")
SRC = {"slug": "fixture-cefrj", "version": "1", "url": None, "license": "TEST (synthetic)",
       "attribution": "synthetic fixture", "sha256": "d" * 64, "retrievedAt": "2026-01-01",
       "redistributable": True}


def lid(lemma, pos="noun"):
    return stable_id(en_identity_key(lemma, pos))


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = self.tmp / "store"
        self.store.mkdir()
        self.dict_dir = self.make_dictionary()

    def make_dictionary(self, version="1", redirects=()):
        res = parse_cefrj(FIX, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        db = self.tmp / f"dict-{version}.sqlite"
        con = create_content_db(db, pack_id="fx-dict", pack_version=version, fixture=True)
        load_en_levels(con, REL, res)
        for old, new in redirects:
            con.execute("INSERT INTO content_redirect(old_id,new_id) VALUES(?,?)", (old, new))
        con.commit()
        con.close()
        dstore = self.tmp / f"dstore{version}"
        dstore.mkdir()
        return build_pack(dstore, db, pack_id="fx-dict", pack_version=version, fixture=True,
                          locales=["en"], releases=[REL])

    def spec(self, **over):
        res = parse_cefrj(FIX, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        tmap = topics.load_topic_map(MAP)
        entries, _ = topics.extract(res, CEFRJ_H, tmap)
        t, m = learning.topic_spec_parts(entries, tmap, "fixture-cefrj")
        s = {"packId": "fx-learning", "packVersion": "1", "fixture": True, "redistributable": True,
             "locales": ["en"], "sourceReleases": [dict(SRC)], "topics": t, "members": m,
             "lessons": [{"slug": "starter-family", "language": "en", "titleEn": "Family",
                          "topic": "family", "levelScale": "starter-curated", "levelLabel": "A1",
                          "curationLabel": "Starter (curated)",
                          "items": [{"lexemeRef": lid("mother"), "evidence": "reviewed",
                                     "reviewedBy": "tester", "reviewedOn": "2026-12-19"},
                                    {"lexemeRef": lid("neighbor"), "evidence": "reviewed",
                                     "reviewedBy": "tester", "reviewedOn": "2026-12-19"}]}]}
        s.update(over)
        return s

    def build(self, spec=None, **kw):
        return learning.build_learning_pack(self.store, spec or self.spec(),
                                            dictionary_pack_dir=kw.pop("dictionary", self.dict_dir), **kw)

    def assertRejected(self, spec, msg=""):
        with self.assertRaises(PackError, msg=msg):
            self.build(spec)
        self.assertEqual([p.name for p in self.store.iterdir()], [], f"leftover files after: {msg}")


class HappyPathTests(Base):
    def test_build_and_validate_against_dictionary(self):
        pack = self.build()
        rep = learning.validate_learning_pack(pack, self.dict_dir)
        self.assertTrue(rep["fixture"])
        self.assertEqual(rep["counts"]["lesson_item"], 2)
        self.assertGreater(rep["counts"]["topic_member"], 5)
        self.assertEqual(rep["refs"]["unresolved"], [])
        m = json.loads((pack / "manifest.json").read_text())
        self.assertEqual(m["packKind"], "learning")
        self.assertEqual(m["dictionaryPack"], {"packId": "fx-dict", "minPackVersion": "1", "schemaVersion": 2})
        self.assertEqual(sorted(p.name for p in pack.iterdir()), ["learning.sqlite", "manifest.json"])

    def test_mapped_members_carry_rule_and_source(self):
        pack = self.build()
        con = sqlite3.connect(f"file:{pack / 'learning.sqlite'}?mode=ro", uri=True)
        bad = con.execute("SELECT COUNT(*) FROM topic_member WHERE evidence='mapped' AND "
                          "(rule_id IS NULL OR source_record_id IS NULL)").fetchone()[0]
        self.assertEqual(bad, 0)
        self.assertGreater(con.execute("SELECT COUNT(*) FROM source_record").fetchone()[0], 0)
        con.close()

    def test_redirected_ref_resolves(self):
        old, new = "old-id-0001", lid("mother")
        d2 = self.make_dictionary("2", redirects=[(old, new)])
        spec = self.spec()
        spec["lessons"][0]["items"][0]["lexemeRef"] = old
        spec["dictionaryPack"] = {"packId": "fx-dict", "minPackVersion": "2"}
        pack = self.build(spec, dictionary=d2)
        rep = learning.validate_learning_pack(pack, d2)
        self.assertEqual(rep["refs"]["redirected"], 1)

    def test_rebuild_is_logically_identical(self):
        a = self.build()
        other = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, other, ignore_errors=True)
        b = learning.build_learning_pack(other, self.spec(), dictionary_pack_dir=self.dict_dir)

        def dump(p):
            con = sqlite3.connect(f"file:{p / 'learning.sqlite'}?mode=ro", uri=True)
            try:
                return {t: sorted(con.execute(f"SELECT * FROM {t}").fetchall())
                        for (t,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            finally:
                con.close()
        self.assertEqual(dump(a), dump(b))

    def test_user_database_is_never_touched(self):
        user = self.tmp / "user.sqlite"
        con = sqlite3.connect(user)
        con.execute("CREATE TABLE saved_word(id TEXT, content_ref TEXT)")
        con.execute("INSERT INTO saved_word VALUES('1', ?)", (lid("mother"),))
        con.commit()
        con.close()
        before = user.read_bytes()
        pack = self.build()
        learning.validate_learning_pack(pack, self.dict_dir)
        self.assertEqual(user.read_bytes(), before)

    def test_dictionary_validator_refuses_a_learning_pack(self):
        pack = self.build()
        with self.assertRaises(PackError):
            validate_pack(pack)


class SpecRuleTests(Base):
    def test_generated_evidence_is_not_allowed(self):
        s = self.spec()
        s["lessons"][0]["items"][0]["evidence"] = "generated"
        self.assertRejected(s, "generated")

    def test_mapped_requires_a_rule(self):
        s = self.spec()
        del s["members"][0]["ruleId"]
        self.assertRejected(s, "mapped without rule")

    def test_source_or_mapped_requires_a_source_record(self):
        s = self.spec()
        del s["members"][0]["source"]
        self.assertRejected(s, "mapped without source")

    def test_reviewed_requires_reviewer_and_date(self):
        for drop in ("reviewedBy", "reviewedOn"):
            s = self.spec()
            del s["lessons"][0]["items"][0][drop]
            self.assertRejected(s, f"reviewed without {drop}")

    def test_bad_review_date(self):
        s = self.spec()
        s["lessons"][0]["items"][0]["reviewedOn"] = "19/12/2026"
        self.assertRejected(s, "date")

    def test_inferred_is_refused_unless_not_shippable(self):
        s = self.spec()
        s["lessons"][0]["items"][0] = {"lexemeRef": lid("mother"), "evidence": "inferred"}
        self.assertRejected(s, "inferred in shippable pack")

    def test_duplicate_member_rejected(self):
        s = self.spec()
        s["members"].append(copy.deepcopy(s["members"][0]))
        self.assertRejected(s, "duplicate member")

    def test_unknown_topic_rejected(self):
        s = self.spec()
        s["members"][0]["topic"] = "no-such-topic"
        self.assertRejected(s, "unknown topic")

    def test_teach_gloss_needs_text_language_and_evidence(self):
        s = self.spec()
        s["lessons"][0]["items"][0]["teachGloss"] = {"text": "a female parent", "lang": "en"}
        self.assertRejected(s, "gloss without evidence")
        s = self.spec()
        s["lessons"][0]["items"][0]["teachGloss"] = {"text": "x", "lang": "en", "evidence": "inferred"}
        self.assertRejected(s, "gloss with inferred evidence")

    def test_reviewed_teach_gloss_is_accepted(self):
        s = self.spec()
        s["lessons"][0]["items"][0]["teachGloss"] = {"text": "synthetic gloss", "lang": "en",
                                                     "evidence": "reviewed"}
        pack = self.build(s)
        learning.validate_learning_pack(pack, self.dict_dir)

    def test_restricted_source_cannot_be_in_a_redistributable_pack(self):
        s = self.spec()
        s["sourceReleases"][0]["redistributable"] = False
        self.assertRejected(s, "restricted source in redistributable pack")

    def test_restricted_source_in_a_non_redistributable_pack_is_allowed(self):
        s = self.spec(redistributable=False)
        s["sourceReleases"][0]["redistributable"] = False
        pack = self.build(s)
        rep = learning.validate_learning_pack(pack, self.dict_dir)
        self.assertFalse(rep["redistributable"])

    def test_missing_license_or_attribution_rejected(self):
        for k in ("license", "attribution"):
            s = self.spec()
            s["sourceReleases"][0][k] = ""
            self.assertRejected(s, k)

    def test_official_looking_level_without_source_is_rejected(self):
        for scale in ("TOCFL", "TBCL", "TOEIC"):
            s = self.spec()
            s["lessons"][0].update(levelScale=scale, levelLabel="L1")
            self.assertRejected(s, scale)

    def test_curated_scale_requires_the_curated_label(self):
        s = self.spec()
        s["lessons"][0]["curationLabel"] = "Beginner"
        self.assertRejected(s, "curation label")

    def test_source_scale_matching_a_release_is_allowed(self):
        s = self.spec()
        s["lessons"][0].update(levelScale="fixture-cefrj", levelLabel="A1", curationLabel=None)
        self.build(s)

    def test_lesson_without_items_rejected(self):
        s = self.spec()
        s["lessons"][0]["items"] = []
        self.assertRejected(s, "empty lesson")

    def test_unresolved_lexeme_ref_is_refused_and_leaves_nothing(self):
        s = self.spec()
        s["lessons"][0]["items"][0]["lexemeRef"] = "not-in-dictionary"
        self.assertRejected(s, "dangling ref")

    def test_sense_ref_must_belong_to_the_lexeme(self):
        s = self.spec()
        s["lessons"][0]["items"][0]["senseRef"] = "no-such-sense"
        self.assertRejected(s, "bad sense")

    def test_dictionary_must_be_the_declared_one_and_new_enough(self):
        s = self.spec()
        s["dictionaryPack"] = {"packId": "fx-dict", "minPackVersion": "9"}
        with self.assertRaises(PackError):  # spec value used only when no dictionary dir is given
            learning.build_learning_pack(self.store, s, dictionary_pack_dir=None, require_real=True)
        pack = learning.build_learning_pack(self.store, s)  # no dictionary check at build time
        with self.assertRaises(PackError):
            learning.validate_learning_pack(pack, self.dict_dir)  # dictionary 1 < required 9
        other = self.make_dictionary("3")
        manifest = json.loads((other / "manifest.json").read_text())
        manifest["packId"] = "someone-else"
        (other / "manifest.json").write_text(json.dumps(manifest))
        with self.assertRaises(PackError):
            learning.validate_learning_pack(pack, other)

    def test_require_real_refuses_fixture_packs(self):
        with self.assertRaises(PackError):
            self.build(require_real=True)


class ForgedPackTests(Base):
    def setUp(self):
        super().setUp()
        self.pack = self.build()

    def mf(self):
        return json.loads((self.pack / "manifest.json").read_text())

    def write_mf(self, m):
        (self.pack / "manifest.json").write_text(json.dumps(m, sort_keys=True))

    def refresh_hash(self):
        m = self.mf()
        m["artifacts"][0]["sha256"] = sha(self.pack / "learning.sqlite")
        m["artifacts"][0]["bytes"] = (self.pack / "learning.sqlite").stat().st_size
        self.write_mf(m)

    def edit_db(self, sql):
        con = sqlite3.connect(self.pack / "learning.sqlite")
        con.executescript(sql)
        con.commit()
        con.close()
        self.refresh_hash()

    def refuse(self, msg=""):
        with self.assertRaises(PackError, msg=msg):
            learning.validate_learning_pack(self.pack, self.dict_dir)

    def test_untouched_pack_is_valid(self):
        learning.validate_learning_pack(self.pack, self.dict_dir)

    def test_tampered_database_fails_the_hash(self):
        with open(self.pack / "learning.sqlite", "r+b") as fh:
            fh.seek(-1, os.SEEK_END)
            fh.write(b"\x00")
        self.refuse("hash")

    def test_wrong_kind_extra_key_and_missing_key(self):
        m = self.mf()
        m["packKind"] = "dictionary"
        self.write_mf(m)
        self.refuse("kind")
        m["packKind"] = "learning"
        m["extra"] = 1
        self.write_mf(m)
        self.refuse("extra key")
        del m["extra"]
        del m["redistributable"]
        self.write_mf(m)
        self.refuse("missing key")

    def test_artifact_path_must_be_the_database(self):
        for bad in ("../learning.sqlite", "/etc/passwd", "media/x.mp3", "other.sqlite"):
            m = self.mf()
            m["artifacts"][0]["path"] = bad
            self.write_mf(m)
            self.refuse(bad)

    def test_second_artifact_or_extra_file_refused(self):
        (self.pack / "notes.txt").write_text("x")
        self.refuse("extra file")

    def test_symlinked_manifest_refused(self):
        real = self.tmp / "m.json"
        real.write_text((self.pack / "manifest.json").read_text())
        (self.pack / "manifest.json").unlink()
        os.symlink(real, self.pack / "manifest.json")
        self.refuse("symlink")

    def test_changed_schema_with_a_recomputed_hash_is_refused(self):
        self.edit_db("CREATE TABLE sneaky(x TEXT);")
        self.refuse("extra table")

    def test_meta_must_match_manifest(self):
        self.edit_db("UPDATE lp_meta SET value='false' WHERE key='fixture';")
        self.refuse("meta mismatch")

    def test_inferred_row_written_after_the_fact_is_refused(self):
        self.edit_db("UPDATE topic_member SET evidence='inferred', rule_id=NULL "
                     "WHERE rowid=(SELECT MIN(rowid) FROM topic_member);")
        self.refuse("inferred")

    def test_check_constraints_cannot_be_bypassed_by_dropping_them(self):
        self.edit_db("PRAGMA writable_schema=ON; UPDATE sqlite_master SET sql=replace(sql,"
                     "'(''source'',''mapped'',''reviewed'',''inferred'')','(''source'',''mapped'',"
                     "''reviewed'',''inferred'',''generated'')') WHERE name='topic_member';")
        self.refuse("modified schema")

    def test_content_change_without_a_new_hash_is_refused(self):
        con = sqlite3.connect(self.pack / "learning.sqlite")
        con.execute("UPDATE topic SET order_no=order_no+1")
        con.commit()
        con.close()
        m = self.mf()
        self.assertEqual((self.pack / "learning.sqlite").stat().st_size, m["artifacts"][0]["bytes"])
        self.refuse("hash only")

    def test_non_redistributable_source_in_a_pack_declared_redistributable_is_refused(self):
        self.edit_db("UPDATE source_release SET redistributable=0;")
        self.refuse("redistributable flag")

    def test_lesson_item_order_must_be_contiguous(self):
        self.edit_db("UPDATE lesson_item SET ord=5 WHERE ord=1;")
        self.refuse("order gap")

    def test_garbage_database_refused(self):
        (self.pack / "learning.sqlite").write_bytes(b"not a database" * 100)
        self.refresh_hash()
        self.refuse("garbage")


class CliTests(Base):
    def test_cli_build_then_validate(self):
        spec = self.tmp / "spec.json"
        spec.write_text(json.dumps(self.spec()))
        rc = main(["build-learning", "--spec", str(spec), "--store", str(self.store),
                   "--dictionary", str(self.dict_dir)])
        self.assertEqual(rc, 0)
        pack = self.store / "fx-learning" / "1"
        self.assertEqual(main(["validate-learning", str(pack), "--dictionary", str(self.dict_dir)]), 0)
        self.assertEqual(main(["validate-learning", str(pack), "--require-real"]), 1)

    def test_cli_rejects_a_bad_spec_with_exit_1(self):
        s = self.spec()
        s["members"][0]["evidence"] = "generated"
        spec = self.tmp / "bad.json"
        spec.write_text(json.dumps(s))
        self.assertEqual(main(["build-learning", "--spec", str(spec), "--store", str(self.store)]), 1)


@unittest.skipUnless(REAL_DICT.is_dir() and (RAW / "SHA256SUMS.txt").is_file(),
                     "NOT RUN: processed/phase0-real-device or raw/ missing")
class RealDataTests(unittest.TestCase):
    def test_topic_members_from_real_cefrj_validate_against_the_bundled_pack(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        csv_path = RAW / "cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv"
        res = parse_cefrj(csv_path, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        tmap = topics.load_topic_map(MAP)
        entries, _ = topics.extract(res, CEFRJ_H, tmap)
        meta = _sources_real(RAW)["meta"]["cefr-j"]
        t, m = learning.topic_spec_parts(entries, tmap, "cefr-j")
        spec = {"packId": "real-topics-probe", "packVersion": "1", "fixture": False, "redistributable": True,
                "locales": ["en"], "topics": t, "members": m,
                "sourceReleases": [{"slug": meta.slug, "version": meta.version, "url": meta.url,
                                    "license": meta.license, "attribution": meta.attribution,
                                    "sha256": meta.input_sha256, "retrievedAt": meta.retrieved_at,
                                    "redistributable": True}]}
        pack = learning.build_learning_pack(tmp, spec, dictionary_pack_dir=REAL_DICT, require_real=True)
        rep = learning.validate_learning_pack(pack, REAL_DICT, require_real=True)
        with_topic = sum(1 for e in entries.values() if any(t["class"] == "topic" for t in e["tags"]))
        self.assertEqual(rep["refs"]["checked"], with_topic)  # lexemes tagged only with non-topic/stray labels get no member
        self.assertEqual(with_topic, 2146)
        self.assertEqual(rep["refs"]["unresolved"], [])
        self.assertEqual(rep["counts"]["topic"], 34)
        self.assertGreater(rep["counts"]["topic_member"], 3000)


if __name__ == "__main__":
    unittest.main()
