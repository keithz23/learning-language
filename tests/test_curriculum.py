"""Slice C tests: starter list generation, validation and summary. Fixtures are synthetic (tmp files)."""
import csv
import shutil
import tempfile
import unittest
from pathlib import Path

from etl import curriculum as cu
from etl.cli import main
from etl.identity import en_identity_key, stable_id

ROOT = Path(__file__).resolve().parent.parent
CAND_COLS = ["lexeme_id", "lexeme_key", "headword", "pos", "cefr", "source_fields", "source_labels",
             "topic_slugs", "rule_ids", "source_key", "source_locator", "flags"]


def cand(word, cefr="A1", pos="noun", flags="", fields="CoreInventory 1", labels="Family life"):
    key = en_identity_key(word, pos)
    return {"lexeme_id": stable_id(key), "lexeme_key": key, "headword": word, "pos": pos, "cefr": cefr,
            "source_fields": fields, "source_labels": labels, "topic_slugs": "family", "rule_ids": "exact-label",
            "source_key": f"{word}|{pos}", "source_locator": "row 1", "flags": flags}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.cands, self.out = self.tmp / "c", self.tmp / "o"
        self.cands.mkdir()

    def write_candidates(self, theme, rows):
        with open(self.cands / f"{theme}.csv", "w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=CAND_COLS, lineterminator="\n")
            w.writeheader()
            w.writerows(rows)

    def rows(self, theme="family"):
        _, rows = cu._read(self.out / f"{theme}.csv")
        return rows

    def edit(self, theme, fn):
        comments, rows = cu._read(self.out / f"{theme}.csv")
        fn(rows)
        cu._write(self.out / f"{theme}.csv", rows)


class GenerateTests(Base):
    def setUp(self):
        super().setUp()
        self.write_candidates("family", [cand("mother"), cand("aunt", "A2"), cand("uncle", "B1"), cand("zed", "B2")])
        self.write_candidates("greetings", [])

    def test_only_starter_levels_and_everything_pending(self):
        rep = cu.generate(self.cands, self.out)
        rows = self.rows()
        self.assertEqual([r["headword"] for r in rows], ["mother", "aunt"])  # A1 first, then A2
        self.assertTrue(all(r["decision"] == "pending" and not r["reviewer"] and not r["reviewed_on"] for r in rows))
        self.assertEqual(rep["family"]["by_cefr"], {"A1": 1, "A2": 1})
        self.assertEqual(self.rows("greetings"), [])

    def test_generated_files_validate_and_carry_no_meaning_columns(self):
        cu.generate(self.cands, self.out)
        self.assertEqual(cu.validate_file(self.out / "family.csv"), [])
        self.assertEqual(cu.validate_file(self.out / "greetings.csv"), [])
        for banned in ("meaning", "gloss", "translation", "definition", "example"):
            self.assertFalse(any(banned in c for c in cu.COLUMNS))

    def test_rerun_is_identical_and_preserves_human_decisions(self):
        cu.generate(self.cands, self.out)
        first = (self.out / "family.csv").read_bytes()
        cu.generate(self.cands, self.out)
        self.assertEqual((self.out / "family.csv").read_bytes(), first)

        def review(rows):
            rows[0].update(decision="keep", reviewer="tester", reviewed_on="2026-12-19", note="core word")
        self.edit("family", review)
        reviewed = (self.out / "family.csv").read_bytes()
        rep = cu.generate(self.cands, self.out)
        self.assertEqual((self.out / "family.csv").read_bytes(), reviewed)
        self.assertEqual(rep["family"]["preserved_decisions"], 1)

    def test_candidate_removed_upstream_keeps_reviewed_row_as_stale_but_drops_pending(self):
        cu.generate(self.cands, self.out)

        def review(rows):
            rows[0].update(decision="drop", reviewer="tester", reviewed_on="2026-12-19")
        self.edit("family", review)
        self.write_candidates("family", [])
        rep = cu.generate(self.cands, self.out)
        self.assertEqual(rep["family"]["stale"], [en_identity_key("mother", "noun")])
        self.assertEqual([r["headword"] for r in self.rows()], ["mother"])


class ValidateTests(Base):
    def setUp(self):
        super().setUp()
        self.write_candidates("family", [cand("mother"), cand("aunt", "A2")])
        cu.generate(self.cands, self.out)
        self.f = self.out / "family.csv"

    def problems(self):
        return cu.validate_file(self.f)

    def mutate(self, fn):
        self.edit("family", fn)
        return self.problems()

    def assertProblem(self, probs, needle):
        self.assertTrue(any(needle in p for p in probs), f"{needle!r} not in {probs}")

    def test_valid_baseline(self):
        self.assertEqual(self.problems(), [])

    def test_invalid_decision(self):
        self.assertProblem(self.mutate(lambda r: r[0].update(decision="yes")), "invalid decision")

    def test_keep_needs_reviewer_and_date(self):
        self.assertProblem(self.mutate(lambda r: r[0].update(decision="keep", reviewed_on="2026-12-19")), "without reviewer")
        self.assertProblem(self.mutate(lambda r: r[0].update(decision="keep", reviewer="tester", reviewed_on="")), "reviewed_on")
        self.assertProblem(self.mutate(lambda r: r[0].update(decision="drop", reviewer="tester", reviewed_on="19/12/2026")), "reviewed_on")
        self.assertProblem(self.mutate(lambda r: r[0].update(decision="unsure", reviewer="", reviewed_on="2026-12-19")), "without reviewer")

    def test_pending_row_must_not_look_reviewed(self):
        self.assertProblem(self.mutate(lambda r: r[0].update(reviewer="tester")), "pending row")

    def test_duplicate_key(self):
        self.assertProblem(self.mutate(lambda r: r.append(dict(r[0]))), "duplicate key")

    def test_malformed_key_and_pos_mismatch(self):
        self.assertProblem(self.mutate(lambda r: r[0].update(lexeme_key="mother")), "malformed")
        self.assertProblem(self.mutate(lambda r: r[0].update(lexeme_key="en|mother|verb")), "pos does not match")

    def test_missing_source_tag(self):
        self.assertProblem(self.mutate(lambda r: r[0].update(source_labels="")), "missing source tag")
        self.assertProblem(self.mutate(lambda r: r[0].update(source_fields=" ")), "missing source tag")

    def test_level_outside_starter_and_wrong_theme(self):
        self.assertProblem(self.mutate(lambda r: r[0].update(cefr="C1")), "outside the starter levels")
        self.assertProblem(self.mutate(lambda r: r[0].update(proposed_theme="work")), "proposed_theme")

    def test_extra_column_is_refused(self):
        text = self.f.read_text(encoding="utf-8").replace("note\n", "note,meaning\n", 1)
        self.f.write_text(text, encoding="utf-8")
        self.assertProblem(self.problems(), "columns are")

    def test_header_must_carry_the_curated_label(self):
        lines = [l for l in self.f.read_text(encoding="utf-8").splitlines() if not l.startswith("#")]
        self.f.write_text("\n".join(lines) + "\n", encoding="utf-8")
        self.assertProblem(self.problems(), "Starter (curated)")

    def test_ragged_row(self):
        with open(self.f, "a", encoding="utf-8") as fh:
            fh.write("en|x|noun,x\n")
        self.assertProblem(self.problems(), "wrong number of fields")


class SummaryTests(Base):
    def test_summary_counts_only_reviewed_and_flags_thin_and_missing(self):
        self.write_candidates("family", [cand(f"w{i}") for i in range(3)])
        cu.generate(self.cands, self.out)

        def review(rows):
            rows[0].update(decision="keep", reviewer="tester", reviewed_on="2026-12-19")
            rows[1].update(decision="unsure", reviewer="tester", reviewed_on="2026-12-19")
        self.edit("family", review)
        s = cu.summarize(self.out, ["family", "greetings"], thin_below=1)
        self.assertEqual((s["family"]["rows"], s["family"]["reviewed"], s["family"]["keep"], s["family"]["pending"]),
                         (3, 2, 1, 1))
        self.assertFalse(s["family"]["thin"])
        self.assertEqual(s["greetings"], {"file": False, "rows": 0, "reviewed": 0, "keep": 0, "thin": True})
        self.assertTrue(cu.summarize(self.out, ["family"], thin_below=2)["family"]["thin"])

    def test_dictionary_resolution(self):
        import sqlite3
        db = self.tmp / "content.sqlite"
        con = sqlite3.connect(db)
        con.execute("CREATE TABLE lexeme(id TEXT)")
        con.execute("INSERT INTO lexeme VALUES(?)", (stable_id(en_identity_key("mother", "noun")),))
        con.commit()
        con.close()
        self.write_candidates("family", [cand("mother"), cand("ghost")])
        cu.generate(self.cands, self.out)
        probs = cu.validate_file(self.out / "family.csv", db)
        self.assertEqual(len(probs), 1)
        self.assertIn("ghost", probs[0])


class ChecklistTests(Base):
    def test_checklist_shows_status_and_cannot_approve(self):
        self.write_candidates("family", [cand("mother"), cand("aunt")])
        cu.generate(self.cands, self.out)
        self.edit("family", lambda r: r[0].update(decision="keep", reviewer="tester", reviewed_on="2026-12-19"))
        md = cu.checklist_markdown(self.out, ["family", "greetings"])
        self.assertIn("1 approved (keep)", md)
        self.assertIn("[x] keep | aunt", md)
        self.assertIn("[ ] pending | mother", md)
        self.assertIn("_file missing_", md)  # greetings has no file here
        # the checklist is output only: no function reads it back
        self.assertFalse(hasattr(cu, "read_checklist"))


class CliTests(Base):
    def test_cli_exit_codes(self):
        self.write_candidates("family", [cand("mother")])
        themes = self.tmp / "themes.csv"
        themes.write_text("theme,topic_slug,note\nfamily,family,x\n", encoding="utf-8")
        args = ["curriculum", "--candidates", str(self.cands), "--out", str(self.out), "--themes", str(themes)]
        self.assertEqual(main(args + ["--generate"]), 0)
        self.edit("family", lambda r: r[0].update(decision="maybe"))
        self.assertEqual(main(args), 1)


REAL = ROOT / "curriculum" / "en"
REPORT_THEMES = ROOT / "taxonomy" / "starter_themes.csv"
REAL_DICT = ROOT / "processed" / "phase0-real-device" / "20261218"


@unittest.skipUnless((REAL / "_candidates" / "family.csv").is_file(), "NOT RUN: curriculum/en/_candidates missing")
class RealListTests(unittest.TestCase):
    def themes(self):
        with open(REPORT_THEMES, encoding="utf-8", newline="") as fh:
            return sorted({r["theme"] for r in csv.DictReader(fh)})

    def test_every_theme_file_exists_and_validates(self):
        for t in self.themes():
            self.assertTrue((REAL / f"{t}.csv").is_file(), t)
            self.assertEqual(cu.validate_file(REAL / f"{t}.csv"), [], t)

    def test_starter_counts_equal_slice_a_candidates(self):
        for t in self.themes():
            with open(REAL / "_candidates" / f"{t}.csv", encoding="utf-8", newline="") as fh:
                want = sorted(r["lexeme_key"] for r in csv.DictReader(fh) if r["cefr"] in cu.LEVELS)
            _, rows = cu._read(REAL / f"{t}.csv")
            self.assertEqual(sorted(r["lexeme_key"] for r in rows), want, t)

    def test_nothing_is_marked_reviewed_by_the_generator(self):
        # Reviewer names/dates may only come from a person; a freshly generated repo has none.
        for t in self.themes():
            _, rows = cu._read(REAL / f"{t}.csv")
            for r in rows:
                if r["decision"] == "pending":
                    self.assertEqual((r["reviewer"], r["reviewed_on"]), ("", ""))

    @unittest.skipUnless(REAL_DICT.is_dir(), "NOT RUN: processed/phase0-real-device missing")
    def test_all_keys_resolve_in_the_bundled_dictionary(self):
        for t in self.themes():
            self.assertEqual(cu.validate_file(REAL / f"{t}.csv", REAL_DICT / "content.sqlite"), [], t)

    def test_greetings_is_empty_and_reported_thin(self):
        s = cu.summarize(REAL, self.themes())
        self.assertEqual(s["greetings"]["rows"], 0)
        self.assertTrue(s["greetings"]["thin"])


if __name__ == "__main__":
    unittest.main()
