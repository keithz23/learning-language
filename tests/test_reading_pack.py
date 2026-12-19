"""Phase 8 slice A tests: reading pack schema, builder and validator. All content here is SYNTHETIC (fixture packs only)."""
import copy
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import reading
from etl.pack import PackError
from tests.test_learning_pack import Base, SRC, lid

S0 = "My mother is a teacher."
S1 = "She works at a school near our neighbor."
S2 = "I like her very much."


def passage(**over):
    p = {"slug": "my-mother", "language": "en", "title": "My mother", "topic": "family",
         "levelScale": "reading-curated", "levelLabel": "A1", "curationLabel": "Reading (curated)",
         "source": {"release": "fixture-cefrj", "key": "synthetic-1"},
         "review": {"status": "approved", "by": "tester", "on": "2026-12-19"},
         "paragraphs": [[S0, {"text": S1, "translation": {"text": "synthetic gloss", "lang": "vi", "evidence": "reviewed"}}], [S2]],
         "vocab": [{"sentence": 0, "surface": "mother", "lexemeRef": lid("mother"), "evidence": "reviewed", "reviewedBy": "tester", "reviewedOn": "2026-12-19"},
                   {"sentence": 1, "surface": "neighbor", "lexemeRef": lid("neighbor"), "evidence": "reviewed", "reviewedBy": "tester", "reviewedOn": "2026-12-19"}],
         "questions": [
             {"kind": "mcq", "prompt": "What is the mother's job?", "explanation": "Sentence 1 says she is a teacher.", "sentence": 0,
              "evidence": "reviewed", "reviewedBy": "tester", "reviewedOn": "2026-12-19",
              "choices": [{"text": "Teacher", "correct": True}, {"text": "Doctor", "correct": False}, {"text": "Cook", "correct": False}]},
             {"kind": "tf", "prompt": "She works near a neighbor.", "explanation": "See the second sentence.", "sentence": 1,
              "evidence": "reviewed", "reviewedBy": "tester", "reviewedOn": "2026-12-19",
              "choices": [{"text": "True", "correct": True}, {"text": "False", "correct": False}]},
             {"kind": "vocab", "prompt": "In 'my mother', mother means…", "explanation": "A female parent.", "sentence": 0, "lexemeRef": lid("mother"),
              "evidence": "reviewed", "reviewedBy": "tester", "reviewedOn": "2026-12-19",
              "choices": [{"text": "female parent", "correct": True}, {"text": "a school", "correct": False}]},
             {"kind": "cloze", "prompt": "She works at a ____.", "explanation": "Second sentence.", "sentence": 1,
              "evidence": "reviewed", "reviewedBy": "tester", "reviewedOn": "2026-12-19",
              "choices": [{"text": "school", "correct": True}]}]}
    p.update(over)
    return p


class ReadingBase(Base):
    def rspec(self, **over):
        s = {"packId": "fx-reading", "packVersion": "1", "fixture": True, "redistributable": True, "sourceReleases": [dict(SRC)],
             "topics": [{"slug": "family", "language": "en", "titleEn": "Family"}], "passages": [passage()]}
        s.update(over)
        return s

    def build(self, spec=None, **kw):
        return reading.build_reading_pack(self.store, spec or self.rspec(), dictionary_pack_dir=kw.pop("dictionary", self.dict_dir), **kw)

    def assertRejected(self, spec, msg=""):
        with self.assertRaises(PackError, msg=msg):
            self.build(spec)
        self.assertEqual([p.name for p in self.store.iterdir()], [], f"leftover files after: {msg}")

    def with_passage(self, **over):
        return self.rspec(passages=[passage(**over)])


class HappyPath(ReadingBase):
    def test_build_validate_and_counts(self):
        pack = self.build()
        rep = reading.validate_reading_pack(pack, self.dict_dir)
        self.assertEqual(rep["counts"], {"source_release": 1, "topic": 1, "passage": 1, "sentence": 3, "passage_vocab": 2, "question": 4})
        m = json.loads((pack / "manifest.json").read_text())
        self.assertEqual(m["packKind"], "reading")
        self.assertEqual(m["locales"], ["en"])
        self.assertEqual(sorted(p.name for p in pack.iterdir()), ["manifest.json", "reading.sqlite"])

    def test_length_and_reading_time_are_computed_not_supplied(self):
        pack = self.build()
        con = sqlite3.connect(f"file:{pack / 'reading.sqlite'}?mode=ro", uri=True)
        self.assertEqual(con.execute("SELECT unit_kind,unit_count,est_minutes FROM passage").fetchone(), ("word", 18, 1))
        con.close()
        self.assertEqual(reading.count_units("zh", "我喜歡學中文。Hello"), 6)
        self.assertEqual(reading.est_minutes("en", 600), 5)
        self.assertEqual(reading.est_minutes("zh", 1), 1)

    def test_chinese_passage_builds_without_dictionary_dir(self):
        spec = self.rspec(topics=[{"slug": "school", "language": "zh", "titleEn": "School", "titleZh": "學校"}],
                          dictionaryPack={"packId": "fx-dict", "minPackVersion": "1"},
                          passages=[passage(slug="zh-1", language="zh", title="我的學校", topic="school", vocab=[], questions=[],
                                            paragraphs=[["我喜歡我的學校。", "老師很好。"]])])
        pack = reading.build_reading_pack(self.store, spec)
        con = sqlite3.connect(f"file:{pack / 'reading.sqlite'}?mode=ro", uri=True)
        self.assertEqual(con.execute("SELECT unit_kind,unit_count FROM passage").fetchone(), ("char", 11))
        con.close()
        self.assertEqual(json.loads((pack / "manifest.json").read_text())["locales"], ["zh"])

    def test_rebuild_is_logically_identical(self):
        a = self.build()
        other = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, other, ignore_errors=True)
        b = reading.build_reading_pack(other, self.rspec(), dictionary_pack_dir=self.dict_dir)

        def dump(p):
            con = sqlite3.connect(f"file:{p / 'reading.sqlite'}?mode=ro", uri=True)
            try:
                return {t: sorted(con.execute(f"SELECT * FROM {t}").fetchall()) for (t,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            finally:
                con.close()
        self.assertEqual(dump(a), dump(b))

    def test_require_real_refuses_fixture(self):
        with self.assertRaises(PackError):
            self.build(require_real=True)


class PendingContentCannotShip(ReadingBase):
    def test_non_approved_statuses_are_refused(self):
        for status in ("pending", "unsure", "drop", "keep", "rejected", None):
            self.assertRejected(self.with_passage(review={"status": status, "by": "tester", "on": "2026-12-19"}), str(status))

    def test_missing_or_incomplete_review_refused(self):
        p = passage(); del p["review"]
        self.assertRejected(self.rspec(passages=[p]), "no review block")
        for bad in ({"status": "approved"}, {"status": "approved", "by": "tester"}, {"status": "approved", "by": "", "on": "2026-12-19"},
                    {"status": "approved", "by": "tester", "on": "19/12/2026"}):
            self.assertRejected(self.with_passage(review=bad), str(bad))

    def test_one_pending_passage_blocks_the_whole_pack(self):
        pending = passage(slug="other", title="Other", review={"status": "pending"})
        self.assertRejected(self.rspec(passages=[passage(), pending]), "mixed")

    def test_schema_itself_cannot_store_a_pending_passage(self):
        pack = self.build()
        con = sqlite3.connect(str(pack / "reading.sqlite"))
        with self.assertRaises(sqlite3.IntegrityError):
            con.execute("UPDATE passage SET review_status='pending'")
        con.close()


class Rejections(ReadingBase):
    def test_question_shapes(self):
        def q(**o):
            d = copy.deepcopy(passage()["questions"][0]); d.update(o); return d
        two = [{"text": "a", "correct": True}, {"text": "b", "correct": True}]
        cases = {
            "unknown kind": q(kind="essay"), "no explanation": q(explanation=" "), "no correct": q(choices=[{"text": "a", "correct": False}, {"text": "b", "correct": False}]),
            "two correct": q(choices=two), "one choice": q(choices=[{"text": "a", "correct": True}]), "duplicate text": q(choices=[{"text": "a", "correct": True}, {"text": "a", "correct": False}]),
            "generated": q(evidence="generated"), "inferred": q(evidence="inferred"), "bad sentence": q(sentence=99),
            "tf with 3": q(kind="tf", choices=[{"text": "t", "correct": True}, {"text": "f", "correct": False}, {"text": "x", "correct": False}]),
            "cloze no blank": q(kind="cloze", prompt="no blank", choices=[{"text": "a", "correct": True}]),
            "cloze wrong answer listed": q(kind="cloze", prompt="a ____", choices=[{"text": "a", "correct": True}, {"text": "b", "correct": False}]),
            "choices not a list": q(choices="x"),
        }
        for name, bad in cases.items():
            self.assertRejected(self.with_passage(questions=[bad]), name)

    def test_vocab_rules(self):
        v = passage()["vocab"][0]
        for name, bad in {"surface not in sentence": {**v, "surface": "zebra"}, "sentence out of range": {**v, "sentence": 7},
                          "inferred evidence": {**v, "evidence": "inferred"}, "reviewed without reviewer": {**v, "reviewedBy": None},
                          "mapped without rule": {**v, "evidence": "mapped", "source": {"release": "fixture-cefrj", "key": "k"}}}.items():
            self.assertRejected(self.with_passage(vocab=[bad]), name)

    def test_unresolvable_lexeme_and_foreign_sense_refused(self):
        bad = copy.deepcopy(passage()["vocab"][0]); bad["lexemeRef"] = "no-such-lexeme"
        self.assertRejected(self.with_passage(vocab=[bad]), "unresolved ref")
        bad2 = copy.deepcopy(passage()["vocab"][0]); bad2["senseRef"] = "no-such-sense"
        self.assertRejected(self.with_passage(vocab=[bad2]), "bad sense")

    def test_levels_and_provenance(self):
        self.assertRejected(self.with_passage(levelScale="tocfl", levelLabel="A"), "official-looking scale without a source")
        self.assertRejected(self.with_passage(levelScale="reading-curated", levelLabel="A1", curationLabel="CEFR"), "curated label")
        self.assertRejected(self.with_passage(levelScale=None, levelLabel="A1"), "label without scale")
        self.assertRejected(self.with_passage(source={"release": "nope", "key": "k"}), "unknown source")
        p = passage(); del p["source"]
        self.assertRejected(self.rspec(passages=[p]), "no provenance")
        self.assertRejected(self.with_passage(topic="nope"), "unknown topic")
        self.assertRejected(self.with_passage(language="zh"), "topic language differs")
        self.assertRejected(self.with_passage(language="fr"), "language")

    def test_text_rules(self):
        self.assertRejected(self.with_passage(paragraphs=[]), "no paragraphs")
        self.assertRejected(self.with_passage(paragraphs=[[]]), "empty paragraph")
        self.assertRejected(self.with_passage(paragraphs=[["   "]]), "blank sentence")
        self.assertRejected(self.with_passage(paragraphs=[["123 456."]]), "no words")
        self.assertRejected(self.with_passage(paragraphs=[[{"text": "Hi there.", "translation": {"text": "x", "lang": "vi", "evidence": "generated"}}]]), "generated translation")

    def test_redistributable_pack_with_restricted_source_refused(self):
        s = self.rspec(); s["sourceReleases"][0]["redistributable"] = False
        self.assertRejected(s, "restricted source in redistributable pack")

    def test_unsafe_names_and_existing_target(self):
        self.assertRejected(self.rspec(packId="../x"), "unsafe id")
        self.build()
        with self.assertRaises(PackError):
            self.build()


class Tampering(ReadingBase):
    def test_validator_catches_changes(self):
        for name, sql in {"schema": "CREATE TABLE sneaky(x)", "meta": "UPDATE rd_meta SET value='x' WHERE key='pack_id'",
                          "text": "UPDATE sentence SET text='changed words here' WHERE ord=0"}.items():
            store = Path(tempfile.mkdtemp()); self.addCleanup(shutil.rmtree, store, ignore_errors=True)
            pack = reading.build_reading_pack(store, self.rspec(), dictionary_pack_dir=self.dict_dir)
            con = sqlite3.connect(str(pack / "reading.sqlite")); con.execute(sql); con.commit(); con.close()
            with self.assertRaises(PackError, msg=name):  # hash mismatch first; recomputing the hash must not hide the schema/meta/text change
                reading.validate_reading_pack(pack)
            m = json.loads((pack / "manifest.json").read_text())
            from etl.hashing import sha256_file
            m["artifacts"][0].update(sha256=sha256_file(pack / "reading.sqlite"), bytes=(pack / "reading.sqlite").stat().st_size)
            (pack / "manifest.json").write_text(json.dumps(m))
            with self.assertRaises(PackError, msg=name + " (rehashed)"):
                reading.validate_reading_pack(pack)

    def test_extra_file_and_wrong_kind(self):
        pack = self.build()
        (pack / "extra.txt").write_text("x")
        with self.assertRaises(PackError):
            reading.validate_reading_pack(pack)
        (pack / "extra.txt").unlink()
        m = json.loads((pack / "manifest.json").read_text()); m["packKind"] = "learning"
        (pack / "manifest.json").write_text(json.dumps(m))
        with self.assertRaises(PackError):
            reading.validate_reading_pack(pack)


class Cli(ReadingBase):
    def test_build_and_validate_commands(self):
        from etl.cli import main
        spec = self.tmp / "spec.json"
        spec.write_text(json.dumps(self.rspec()), encoding="utf-8")
        self.assertEqual(main(["build-reading", "--spec", str(spec), "--store", str(self.store), "--dictionary", str(self.dict_dir)]), 0)
        pack = self.store / "fx-reading" / "1"
        self.assertEqual(main(["validate-reading", str(pack), "--dictionary", str(self.dict_dir)]), 0)
        self.assertEqual(main(["validate-reading", str(pack), "--require-real"]), 1)  # a fixture is not shippable

    def test_pending_spec_fails_with_nonzero_exit_and_no_pack(self):
        from etl.cli import main
        spec = self.tmp / "spec.json"
        spec.write_text(json.dumps(self.with_passage(review={"status": "pending"})), encoding="utf-8")
        self.assertEqual(main(["build-reading", "--spec", str(spec), "--store", str(self.store)]), 1)
        self.assertEqual(list(self.store.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
