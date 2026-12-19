"""Slice A tests: CEFR-J topic recovery.

tests/fixtures/fixture-cefrj_topics.csv is hand-written SYNTHETIC data (not real CEFR-J content).
Real-data tests read raw/ and processed/ and are skipped with "NOT RUN: ... missing" when absent.
"""
import csv
import hashlib
import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from etl import topics
from etl.cefrj import SCALE_CEFRJ, parse_cefrj
from etl.cli import CEFRJ_H, main
from etl.identity import en_identity_key, stable_id
from etl.load import ReleaseMeta, load_en_levels
from etl.schema import create_content_db

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "fixture-cefrj_topics.csv"
MAP = ROOT / "taxonomy" / "topic_map.csv"
THEMES = ROOT / "taxonomy" / "starter_themes.csv"
RAW_CSV = ROOT / "raw" / "cefr-j" / "1.5" / "cefrj-vocabulary-profile-1.5.csv"
REAL_PACK = ROOT / "processed" / "phase0-real-device" / "20261218" / "content.sqlite"


def parsed(path=FIX):
    return parse_cefrj(path, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)


def run(path=FIX):
    res = parsed(path)
    entries, occ = topics.extract(res, CEFRJ_H, topics.load_topic_map(MAP))
    return res, entries, occ


def key(lemma, pos):
    return en_identity_key(lemma, pos)


class MapValidationTests(unittest.TestCase):
    def rows(self, **over):
        r = {"source_field": "Threshold", "source_label": "Weather", "topic_slug": "weather",
             "kind": "topic", "rule_id": "exact-label"}
        r.update(over)
        return [r]

    def test_valid_row_loads(self):
        self.assertIsNotNone(topics.TopicMap(self.rows()).lookup("Threshold", " weather "))

    def test_rejects_bad_rows(self):
        for bad in (dict(kind="other"), dict(source_field="Nope"), dict(topic_slug=""),
                    dict(kind="stray"), dict(rule_id="")):
            with self.assertRaises(ValueError, msg=str(bad)):
                topics.TopicMap(self.rows(**bad))

    def test_rejects_duplicate_after_normalisation(self):
        rows = self.rows() + self.rows(source_label="WEATHER")
        with self.assertRaises(ValueError):
            topics.TopicMap(rows)

    def test_shipped_map_loads_and_has_no_fuzzy_rows(self):
        m = topics.load_topic_map(MAP)
        self.assertTrue(m.by_key)
        for r in m.by_key.values():
            self.assertTrue(r["rule_id"])


class FixtureTests(unittest.TestCase):
    def setUp(self):
        self.res, self.entries, self.occ = run()

    def tags(self, lemma, pos):
        return self.entries[key(lemma, pos)]["tags"]

    def test_counts_reconcile(self):
        c = self.res.counts
        self.assertEqual(c["input"], c["imported"] + c["rejected"] + c["duplicate_collapsed"])
        rep = topics.summarize(self.res, self.occ, self.entries)
        self.assertTrue(rep["reconciles"])
        self.assertEqual(rep["tag_occurrences"], sum(rep["occurrences_by_class"].values()))

    def test_case_and_spelling_variants_map_by_rule(self):
        slugs = {(t["field"], t["slug"]) for t in self.tags("meal", "noun")}
        self.assertEqual(slugs, {("CoreInventory 1", "food-drink"), ("CoreInventory 2", "food-drink")})
        bus = {t["slug"]: t["rule_id"] for t in self.tags("bus", "noun") if t["field"] == "CoreInventory 2"}
        self.assertEqual(bus, {"transport": "spelling-variant"})
        self.assertEqual({t["slug"] for t in self.tags("painting", "noun")}, {"arts"})

    def test_multiple_frameworks_keep_both_fields(self):
        fields = {t["field"] for t in self.tags("mother", "noun")}
        self.assertEqual(fields, {"CoreInventory 1", "Threshold"})

    def test_slash_headword_uses_first_form_like_the_pack(self):
        e = self.entries[key("neighbor", "noun")]
        self.assertEqual(e["headword"], "neighbor")
        self.assertEqual(e["lexeme_id"], stable_id("en|neighbor|noun"))

    def test_same_lemma_different_pos_are_separate(self):
        self.assertIn(key("book", "noun"), self.entries)
        self.assertIn(key("book", "verb"), self.entries)
        self.assertNotEqual(self.entries[key("book", "noun")]["lexeme_id"],
                            self.entries[key("book", "verb")]["lexeme_id"])

    def test_collapsed_duplicate_rows_union_their_tags(self):
        self.assertEqual({t["slug"] for t in self.tags("dup", "noun")}, {"family", "daily-life"})

    def test_conflicting_level_duplicates_are_quarantined_and_untagged(self):
        self.assertNotIn(key("conflict", "noun"), self.entries)
        self.assertTrue(any("conflicting duplicate" in q.reason for q in self.res.quarantine))

    def test_untagged_rows_have_no_entry(self):
        self.assertNotIn(key("untagged", "noun"), self.entries)

    def test_stray_non_topic_and_unmapped_are_classified_not_mapped(self):
        cls = {(o["headword"], o["class"]) for o in self.occ}
        self.assertIn(("darling", "stray"), cls)
        self.assertIn(("idiom", "non-topic"), cls)
        self.assertIn(("oddword", "unmapped"), cls)
        for o in self.occ:
            if o["class"] != "topic":
                self.assertEqual(o["slug"], "")

    def test_candidates_exclude_unmapped_stray_and_non_topic(self):
        themes = topics.load_themes(THEMES)
        every = set()
        for slugs in themes.values():
            every.update(r["headword"] for r in topics.candidate_rows(self.entries, slugs))
        self.assertTrue({"darling", "idiom", "oddword"}.isdisjoint(every))

    def test_family_theme_rows_and_order(self):
        rows = topics.candidate_rows(self.entries, ["family"])
        self.assertEqual([(r["cefr"], r["headword"]) for r in rows],
                         [("A1", "mother"), ("A2", "dup"), ("A2", "neighbor")])
        self.assertTrue(all(r["rule_ids"] for r in rows))

    def test_greetings_is_declared_empty(self):
        themes = topics.load_themes(THEMES)
        self.assertEqual(themes["greetings"], [])

    def test_candidates_resolve_against_a_pack_built_from_the_same_csv(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        db = tmp / "c.sqlite"
        con = create_content_db(db, pack_id="t", pack_version="1", fixture=True)
        meta = ReleaseMeta(slug="fixture-cefrj", version="1", url=None, license="TEST",
                           attribution="test", input_sha256="d" * 64, retrieved_at="2026-01-01")
        load_en_levels(con, meta, self.res)
        con.close()
        r = topics.resolve_in_pack(self.entries, db)
        self.assertEqual(r["unresolved"], [])
        self.assertEqual(r["resolved"], len(self.entries))
        # a missing lexeme is reported, never guessed
        e2 = dict(self.entries)
        e2["en|ghost|noun"] = {"lexeme_id": stable_id("en|ghost|noun"), "lexeme_key": "en|ghost|noun"}
        self.assertEqual(topics.resolve_in_pack(e2, db)["unresolved"], ["en|ghost|noun"])

    def test_output_is_deterministic(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        themes = topics.load_themes(THEMES)
        topics.write_candidates(tmp / "a", self.entries, themes)
        _, e2, _ = run()
        topics.write_candidates(tmp / "b", e2, themes)
        for f in sorted((tmp / "a").iterdir()):
            self.assertEqual(f.read_bytes(), (tmp / "b" / f.name).read_bytes())
        greet = (tmp / "a" / "greetings.csv").read_text(encoding="utf-8")
        self.assertEqual(greet.strip(), ",".join(topics.CANDIDATE_COLUMNS))


class CliTests(unittest.TestCase):
    def make_raw(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        raw = tmp / "raw"
        d = raw / "cefr-j" / "1.5"
        d.mkdir(parents=True)
        f = d / "cefrj-vocabulary-profile-1.5.csv"
        shutil.copy(FIX, f)
        digest = hashlib.sha256(f.read_bytes()).hexdigest()
        (raw / "SHA256SUMS.txt").write_text(f"{digest}  raw/cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv\n")
        return tmp, raw, f

    def test_cli_writes_report_and_candidates_without_touching_raw(self):
        tmp, raw, f = self.make_raw()
        before = f.read_bytes()
        rc = main(["topics", "--raw", str(raw), "--staging", str(tmp / "st"), "--out", str(tmp / "out"),
                   "--topic-map", str(MAP), "--themes", str(THEMES)])
        self.assertEqual(rc, 0)
        self.assertEqual(f.read_bytes(), before)
        rep = json.loads((tmp / "st" / "cefr-j" / "1.5" / "topics.report.json").read_text())
        self.assertTrue(rep["reconciles"])
        self.assertTrue((tmp / "out" / "family.csv").is_file())

    def test_cli_refuses_output_under_raw(self):
        tmp, raw, _ = self.make_raw()
        rc = main(["topics", "--raw", str(raw), "--staging", str(tmp / "st"), "--out", str(raw / "x"),
                   "--topic-map", str(MAP), "--themes", str(THEMES)])
        self.assertEqual(rc, 2)

    def test_cli_fails_when_raw_hash_mismatches(self):
        tmp, raw, f = self.make_raw()
        f.chmod(0o644)
        f.write_text(f.read_text() + "extra,noun,A1,,,\n")
        rc = main(["topics", "--raw", str(raw), "--staging", str(tmp / "st"), "--out", str(tmp / "out"),
                   "--topic-map", str(MAP), "--themes", str(THEMES)])
        self.assertEqual(rc, 1)


@unittest.skipUnless(RAW_CSV.is_file(), "NOT RUN: raw/cefr-j missing")
class RealDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.res, cls.entries, cls.occ = run(RAW_CSV)

    def test_every_tagged_row_is_accounted_for(self):
        rep = topics.summarize(self.res, self.occ, self.entries)
        self.assertTrue(rep["reconciles"])
        self.assertEqual(rep["source_rows"], 7799)
        self.assertEqual(rep["rows_with_any_tag"], 2157)
        self.assertEqual(sum(rep["occurrences_by_class"].values()), 3545)

    def test_only_known_labels_are_unmapped_stray_or_non_topic(self):
        rep = topics.summarize(self.res, self.occ, self.entries)
        self.assertEqual({x["label"] for x in rep["unmapped_labels"]},
                         {"Adjectives: personality, description, feelings", "Dimensions",
                          "Hobbies and lifestyles"})
        self.assertEqual({x["label"] for x in rep["stray_values"]}, {"darling", "重複？"})
        self.assertEqual({x["label"] for x in rep["non_topic_labels"]},
                         {"Collocation", "Idiomatic expressions"})

    def test_starter_theme_a1_a2_counts_match_the_independent_count(self):
        themes = topics.load_themes(THEMES)
        got = {t: {lv: sum(1 for r in topics.candidate_rows(self.entries, s) if r["cefr"] == lv)
                   for lv in ("A1", "A2")} for t, s in themes.items()}
        self.assertEqual(got["family"], {"A1": 29, "A2": 6})
        self.assertEqual(got["food-drinks"], {"A1": 56, "A2": 41})
        self.assertEqual(got["greetings"], {"A1": 0, "A2": 0})

    @unittest.skipUnless(REAL_PACK.is_file(), "NOT RUN: processed/phase0-real-device missing")
    def test_all_candidates_resolve_in_the_bundled_dictionary_pack(self):
        r = topics.resolve_in_pack(self.entries, REAL_PACK)
        self.assertEqual(r["unresolved"], [])
        self.assertEqual(r["resolved"], 2157)


if __name__ == "__main__":
    unittest.main()
