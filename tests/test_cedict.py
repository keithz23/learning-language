"""Tests for the CC-CEDICT adapter.

Files named tests/fixtures/fixture-cedict_sample* are hand-written SYNTHETIC
data, not real CC-CEDICT content. Real-data tests read raw/ and are skipped
with "NOT RUN: raw/ missing" when it is absent.
"""
import gzip
import tempfile
import unicodedata
import unittest
from pathlib import Path

from etl.cedict import parse_cedict, read_cedict_header

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
RAW = ROOT / "raw"
SAMPLE = FIX / "fixture-cedict_sample.txt"
REAL = RAW / "cc-cedict/2026-12-17/cedict_1_0_ts_utf-8_mdbg.txt"
REAL_GZ = RAW / "cc-cedict/2026-12-17/cedict_1_0_ts_utf-8_mdbg.txt.gz"


def recs():
    return {r.source_key: r for r in parse_cedict(SAMPLE).records}


def reconciles(c):
    return c["input"] == c["imported"] + c["rejected"] + c["duplicate_collapsed"]


def sig(res):
    return [(r.source_key, r.locator, r.original_text, r.fields) for r in res.records]


class FixtureTests(unittest.TestCase):
    def test_polyphone_gives_two_records_distinct_keys(self):
        r = recs()
        a, b = r["行|行|hang2"], r["行|行|xing2"]
        self.assertEqual(a.fields["glosses"], ["row", "line", "profession"])
        self.assertEqual(b.fields["pinyin_numbered"], "xing2")
        self.assertNotEqual(a.source_key, b.source_key)

    def test_trad_simp_differ_and_u_colon_verbatim(self):
        r = recs()
        x = r["學習|学习|xue2 xi2"]
        self.assertEqual((x.fields["trad"], x.fields["simp"]), ("學習", "学习"))
        self.assertIn("綠|绿|lu:4", r)

    def test_nfc_applied_and_original_preserved(self):
        r = recs()
        k = "\u00c1|A|a1"
        self.assertIn(k, r)
        self.assertTrue(unicodedata.is_normalized("NFC", r[k].fields["trad"]))
        self.assertEqual(r[k].original_text, "A\u0301 A [a1] /decomposed A with acute (not NFC)/")

    def test_gloss_with_brackets_parsed_by_first_bracket_only(self):
        r = recs()["字典|字典|zi4 dian3"]
        self.assertEqual(r.fields["pinyin_numbered"], "zi4 dian3")
        self.assertEqual(r.fields["glosses"],
                         ["dictionary [Taiwan pr. [zi4 dian3]]", "note: see [also] x"])

    def test_taiwan_pr_and_cl_stay_in_gloss_verbatim(self):
        r = recs()
        self.assertIn("Taiwan pr. [zi4 dian3]", r["字典|字典|zi4 dian3"].fields["glosses"][0])
        self.assertEqual(r["愛|爱|ai4"].fields["glosses"], ["to love", "CL:個|个[ge4]"])

    def test_empty_gloss_segments_dropped(self):
        self.assertEqual(recs()["重複|重复|chong2 fu4"].fields["glosses"], ["to repeat", "repeat"])

    def test_malformed_line_quarantined(self):
        q = [x for x in parse_cedict(SAMPLE).quarantine if x.reason == "malformed entry"]
        self.assertEqual(len(q), 1)
        self.assertEqual(q[0].original_text, "壞行 坏行 [huai4 xing2] no slashes here")
        self.assertEqual(q[0].locator, "line 13")

    def test_empty_gloss_quarantined(self):
        q = [x for x in parse_cedict(SAMPLE).quarantine if x.reason == "empty gloss"]
        self.assertEqual(len(q), 1)
        self.assertEqual(q[0].original_text, "空 空 [kong1] / /")

    def test_comments_skipped_not_counted_as_input(self):
        c = parse_cedict(SAMPLE).counts
        self.assertEqual((c["input"], c["imported"], c["rejected"], c["duplicate_collapsed"]), (10, 8, 2, 0))

    def test_locator_and_original_are_raw_line_without_eol(self):
        r = recs()["行|行|hang2"]
        self.assertEqual(r.locator, "line 6")
        self.assertEqual(r.original_text, "行 行 [hang2] /row/line/profession/")

    def test_crlf_equals_lf(self):
        a = parse_cedict(SAMPLE)
        b = parse_cedict(FIX / "fixture-cedict_sample_lf.txt")
        self.assertEqual(sig(a), sig(b))
        self.assertEqual(a.counts, b.counts)

    def test_gzip_equals_plain(self):
        a = parse_cedict(SAMPLE)
        b = parse_cedict(FIX / "fixture-cedict_sample.txt.gz")
        self.assertEqual(sig(a), sig(b))
        self.assertEqual(a.counts, b.counts)

    def test_counts_reconcile(self):
        self.assertTrue(reconciles(parse_cedict(SAMPLE).counts))

    def test_header_metadata_read(self):
        h = read_cedict_header(SAMPLE)
        self.assertEqual(h["entries"], "10")
        self.assertEqual(h["date"], "2026-01-01T00:00:00Z")
        self.assertEqual(read_cedict_header(FIX / "fixture-cedict_sample.txt.gz"), h)

    def _tmp(self, name, data):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        p = Path(d.name) / name
        p.write_bytes(data)
        return p

    def test_bom_equals_clean_plain_and_gzip(self):
        raw = SAMPLE.read_bytes()
        bom = b"\xef\xbb\xbf" + raw
        base = parse_cedict(SAMPLE)
        for name, data in (("bom.txt", bom), ("bom.txt.gz", gzip.compress(bom))):
            p = self._tmp(name, data)
            res = parse_cedict(p)
            self.assertEqual(sig(res), sig(base))
            self.assertEqual(res.counts, base.counts)
            self.assertEqual(read_cedict_header(p), read_cedict_header(SAMPLE))

    def test_duplicate_keys_identical_collapsed_conflicting_quarantined(self):
        text = ("# c\n"
                "行 行 [hang2] /row/\n"
                "行 行 [hang2] /row/\n"
                "字 字 [zi4] /character/\n"
                "字 字 [zi4] /something else/\n")
        res = parse_cedict(self._tmp("dup.txt", text.encode("utf-8")))
        c = res.counts
        self.assertEqual((c["input"], c["imported"], c["rejected"], c["duplicate_collapsed"]), (4, 2, 1, 1))
        self.assertTrue(reconciles(c))
        self.assertEqual([r.locator for r in res.records], ["line 2", "line 4"])
        self.assertEqual(res.records[1].fields["glosses"], ["character"])
        self.assertEqual(len(res.quarantine), 1)
        q = res.quarantine[0]
        self.assertEqual(q.reason, "conflicting duplicate: differing glosses")
        self.assertEqual((q.locator, q.original_text), ("line 5", "字 字 [zi4] /something else/"))


class RealDataTests(unittest.TestCase):
    @unittest.skipUnless(RAW.exists(), "NOT RUN: raw/ missing")
    def test_real_cedict_counts(self):
        res = parse_cedict(REAL)
        c = res.counts
        h = read_cedict_header(REAL)
        print(f"\n[cedict] {c} header={h.get('entries')} date={h.get('date')}")
        self.assertEqual(c["input"], int(h["entries"]))
        self.assertEqual(c["input"], 125595)
        self.assertEqual(c["rejected"], 0)
        self.assertEqual(c["duplicate_collapsed"], 0)
        self.assertTrue(reconciles(c))
        self.assertTrue(any(r.fields["trad"] != r.fields["simp"] for r in res.records))
        self.assertTrue(any("u:" in r.fields["pinyin_numbered"] for r in res.records))

    @unittest.skipUnless(RAW.exists(), "NOT RUN: raw/ missing")
    def test_real_gzip_equals_plain(self):
        self.assertEqual(sig(parse_cedict(REAL)), sig(parse_cedict(REAL_GZ)))


if __name__ == "__main__":
    unittest.main()
