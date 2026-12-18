"""Tests for the CEFR-J / Octanove adapter.

Files named tests/fixtures/fixture-*.csv are hand-written SYNTHETIC data, not
real CEFR-J or Octanove content. Real-data tests read raw/ and are skipped
with "NOT RUN: raw/ missing" when it is absent.
"""
import unittest
from pathlib import Path

from etl.cefrj import SCALE_CEFRJ, SCALE_OCTANOVE, parse_cefrj

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
RAW = ROOT / "raw"
CEFRJ_H = ["headword", "pos", "CEFR", "CoreInventory 1", "CoreInventory 2", "Threshold"]
OCT_H = ["headword", "pos", "CEFR", "notes"]
REAL_CEFRJ = RAW / "cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv"
REAL_OCT = RAW / "cefr-j-octanove-c1c2/1.0/octanove-vocabulary-profile-c1c2-1.0.csv"


def cefrj(name="fixture-cefrj_sample.csv"):
    return parse_cefrj(FIX / name, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)


def octa():
    return parse_cefrj(FIX / "fixture-octanove_sample.csv", scale=SCALE_OCTANOVE, expect_header=OCT_H)


def by_lemma(res):
    return {(r.fields["lemma"], r.fields["pos"]): r for r in res.records}


def reconciles(c):
    return c["input"] == c["imported"] + c["rejected"] + c["duplicate_collapsed"]


class FixtureTests(unittest.TestCase):
    def test_slash_variants_split_lemma_first(self):
        r = by_lemma(cefrj())
        self.assertEqual(r[("analyze", "verb")].fields["variants"], ["analyse"])
        am = r[("a.m.", "adverb")]
        self.assertEqual(am.fields["variants"], ["A.M.", "am", "AM"])
        self.assertEqual(am.fields["level"], "A1")
        self.assertEqual(am.fields["scale"], "CEFR-J")
        self.assertEqual(am.source_key, "a.m./A.M./am/AM|adverb")
        self.assertEqual(am.locator, "row 3")

    def test_headword_two_pos_two_records(self):
        r = by_lemma(cefrj())
        self.assertIn(("book", "noun"), r)
        self.assertIn(("book", "verb"), r)

    def test_decomposed_e_is_nfc_and_trailing_space_trimmed(self):
        r = by_lemma(cefrj())
        self.assertIn(("caf\u00e9", "noun"), r)
        self.assertIn(("hello", "interjection"), r)
        self.assertEqual(r[("hello", "interjection")].original_text.split(",")[0], "hello ")

    def test_metadata_and_pos(self):
        r = by_lemma(cefrj())
        be = r[("be", "be-verb")]
        self.assertEqual(be.raw_metadata["pos_raw"], "be-verb")
        self.assertEqual(be.raw_metadata["CoreInventory 1"], "x")
        self.assertEqual(be.raw_metadata["Threshold"], "z")
        self.assertEqual(r[("run", "modal-auxiliary")].raw_metadata["pos_raw"], "modal auxiliary")

    def test_unknown_pos_kept_unknown_original_preserved(self):
        r = by_lemma(octa())
        v = r[("remonstrate", "unknown")]
        self.assertEqual(v.raw_metadata["pos_raw"], "vern")
        self.assertEqual(v.original_text, "remonstrate,vern,C2,")

    def test_empty_pos_quarantined_with_reason(self):
        res = octa()
        q = [x for x in res.quarantine if x.reason == "empty pos"]
        self.assertEqual(len(q), 1)
        self.assertIn("batter", q[0].original_text)
        self.assertEqual(q[0].locator, "row 3")

    def test_identical_duplicate_collapsed_and_counted(self):
        res = octa()
        self.assertEqual(res.counts["duplicate_collapsed"], 2)
        cloaks = [x for x in res.records if x.fields["lemma"] == "cloak"]
        self.assertEqual(len(cloaks), 1)
        self.assertEqual(cloaks[0].locator, "row 4")
        self.assertEqual([m["locator"] for m in cloaks[0].raw_metadata["merged_rows"]], ["row 4", "row 5"])

    def test_same_level_different_notes_imported_once_with_merged_rows(self):
        res = octa()
        cast = [x for x in res.records if x.fields["lemma"] == "cast"]
        self.assertEqual(len(cast), 1)
        m = cast[0].raw_metadata["merged_rows"]
        self.assertEqual([x["notes"] for x in m], ["hire actors", "say or suggest something"])
        self.assertEqual([x["locator"] for x in m], ["row 10", "row 11"])
        self.assertEqual(m[1]["original_text"], "cast,verb,C1,say or suggest something")

    def test_original_text_is_raw_physical_line(self):
        r = by_lemma(cefrj())
        self.assertEqual(r[("hello", "interjection")].original_text, "hello ,interjection,A1,,,")

    def test_conflicting_duplicate_both_rows_quarantined(self):
        res = octa()
        q = [x for x in res.quarantine if x.reason == "conflicting duplicate: differing CEFR"]
        self.assertEqual(len(q), 2)
        self.assertFalse([x for x in res.records if x.fields["lemma"] == "resin"])

    def test_empty_headword_quarantined(self):
        q = [x for x in octa().quarantine if x.reason == "empty headword"]
        self.assertEqual(len(q), 1)

    def test_counts_reconcile(self):
        c = octa().counts
        self.assertEqual((c["input"], c["imported"], c["rejected"], c["duplicate_collapsed"]), (11, 5, 4, 2))
        self.assertTrue(reconciles(c))
        c = cefrj().counts
        self.assertEqual((c["input"], c["imported"], c["rejected"]), (10, 10, 0))
        self.assertTrue(reconciles(c))

    def test_bom_and_crlf_parse_same_as_clean(self):
        def sig(res):
            return [(r.source_key, r.fields, r.raw_metadata, r.locator) for r in res.records]
        base = cefrj()
        self.assertEqual(sig(base), sig(cefrj("fixture-cefrj_sample_bom.csv")))
        clean = cefrj("fixture-cefrj_sample_clean.csv")
        self.assertEqual(sig(base), sig(clean))
        self.assertEqual(clean.counts, base.counts)

    def test_bad_header_raises(self):
        with self.assertRaises(ValueError) as cm:
            parse_cefrj(FIX / "fixture-octanove_sample.csv", scale="x", expect_header=CEFRJ_H)
        self.assertIn("expected", str(cm.exception))
        self.assertIn("notes", str(cm.exception))


class RowValidationTests(unittest.TestCase):
    def test_cefrj_bad_column_count_and_invalid_level_quarantined(self):
        res = cefrj("fixture-cefrj_badrows.csv")
        got = [(q.locator, q.reason) for q in res.quarantine]
        self.assertEqual(got, [("row 2", "bad column count"), ("row 3", "bad column count"),
                               ("row 4", "invalid level"), ("row 5", "invalid level")])
        self.assertEqual([r.fields["lemma"] for r in res.records], ["okword", "blankrow2"])
        self.assertEqual(res.quarantine[0].original_text, "shortrow,noun,A1")
        c = res.counts
        self.assertEqual((c["input"], c["imported"], c["rejected"]), (6, 2, 4))
        self.assertTrue(reconciles(c))

    def test_octanove_bad_column_count_and_invalid_level_quarantined(self):
        res = parse_cefrj(FIX / "fixture-octanove_badrows.csv", scale=SCALE_OCTANOVE, expect_header=OCT_H)
        got = [(q.locator, q.reason) for q in res.quarantine]
        self.assertEqual(got, [("row 2", "bad column count"), ("row 3", "bad column count"),
                               ("row 4", "invalid level"), ("row 5", "invalid level")])
        self.assertEqual([r.fields["lemma"] for r in res.records], ["okword"])
        self.assertTrue(reconciles(res.counts))

    def test_levels_parameter_overrides_default(self):
        res = parse_cefrj(FIX / "fixture-octanove_badrows.csv", scale=SCALE_OCTANOVE,
                          expect_header=OCT_H, levels={"B2", "C1", "C2"})
        self.assertEqual([r.fields["lemma"] for r in res.records], ["okword", "badlevel"])

    def test_unknown_scale_rejected(self):
        with self.assertRaises(ValueError) as cm:
            parse_cefrj(FIX / "fixture-cefrj_sample.csv", scale="cefrj", expect_header=CEFRJ_H)
        self.assertIn("scale", str(cm.exception))


REJ, COL = 44, 38


class RealDataTests(unittest.TestCase):
    def _check(self, path, scale, header, n, levels):
        res = parse_cefrj(path, scale=scale, expect_header=header)
        c = res.counts
        from collections import Counter
        lv = Counter(r.fields["level"] for r in res.records)
        print(f"\n[{scale}] {c} levels={dict(sorted(lv.items()))}")
        self.assertEqual(c["input"], n)
        self.assertTrue(reconciles(c))
        self.assertTrue(set(lv) <= levels)
        return res

    @unittest.skipUnless(RAW.exists(), "NOT RUN: raw/ missing")
    def test_real_cefrj_counts(self):
        res = self._check(REAL_CEFRJ, SCALE_CEFRJ, CEFRJ_H, 7799, {"A1", "A2", "B1", "B2"})
        self.assertEqual(res.counts["imported"], 7799)

    @unittest.skipUnless(RAW.exists(), "NOT RUN: raw/ missing")
    def test_real_octanove_counts(self):
        res = self._check(REAL_OCT, SCALE_OCTANOVE, OCT_H, 2136, {"C1", "C2"})
        self.assertEqual(res.counts["rejected"], REJ)
        self.assertEqual(res.counts["duplicate_collapsed"], COL)
        self.assertEqual(res.counts["imported"], 2136 - REJ - COL)


if __name__ == "__main__":
    unittest.main()
