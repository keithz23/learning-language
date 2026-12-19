import csv
import datetime
import json
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from etl import curriculum as cu, review as rv
from tests.test_curriculum import CAND_COLS, cand

TODAY = datetime.date(2026, 12, 19)


class Base(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        c = self.root / "en" / "_candidates"
        c.mkdir(parents=True)
        with open(c / "family.csv", "w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=CAND_COLS, lineterminator="\n")
            w.writeheader()
            w.writerows([cand("mother"), cand("aunt", "A2"), cand("uncle", "A1")])
        cu.generate(c, self.root / "en")
        self.key = "en|aunt|noun"

    def row(self, key=None):
        return next(r for r in rv.load_rows(self.root, "en", "family") if r["lexeme_key"] == (key or self.key))


class PureTests(Base):
    def test_load_filter_and_evidence(self):
        rows = rv.load_rows(self.root, "en")
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(r["decision"] == "pending" for r in rows))
        self.assertEqual(self.row()["evidence"]["source_locator"], "row 1")
        self.assertEqual(rv.load_rows(self.root, "en", "family", "keep"), [])
        with self.assertRaises(rv.ReviewError):
            rv.load_rows(self.root, "vi")
        with self.assertRaises(rv.ReviewError):
            rv.load_rows(self.root, "en", "nope")

    def test_nothing_is_approved_until_a_person_decides(self):
        self.assertEqual(rv.coverage(self.root, "en")["total"], {"rows": 3, "pending": 3, "keep": 0, "drop": 0, "unsure": 0, "reviewed": 0})

    def test_review_writes_canonical_csv_with_reviewer_and_date_and_validates(self):
        r = rv.apply_review(self.root, "en", "family", self.key, "keep", "Tester", "core word", TODAY)
        self.assertEqual((r["decision"], r["reviewer"], r["reviewed_on"], r["note"]), ("keep", "Tester", "2026-12-19", "core word"))
        self.assertEqual(cu.validate_file(self.root / "en" / "family.csv"), [])
        self.assertEqual(cu.summarize(self.root / "en", ["family"], thin_below=1)["family"]["keep"], 1)
        cov = rv.coverage(self.root, "en")
        self.assertEqual((cov["total"]["reviewed"], cov["total"]["pending"], cov["themes"]["family"]["keep"]), (1, 2, 1))

    def test_other_rows_and_comments_are_untouched(self):
        before = {r["lexeme_key"]: r for r in rv.load_rows(self.root, "en", "family")}
        text0 = (self.root / "en" / "family.csv").read_text(encoding="utf-8")
        rv.apply_review(self.root, "en", "family", self.key, "drop", "Tester", "", TODAY)
        after = {r["lexeme_key"]: r for r in rv.load_rows(self.root, "en", "family")}
        for k in before:
            if k != self.key:
                self.assertEqual(before[k], after[k])
        self.assertTrue((self.root / "en" / "family.csv").read_text(encoding="utf-8").startswith(text0.split("lexeme_key")[0]))

    def test_reset_to_pending_clears_reviewer_and_date(self):
        rv.apply_review(self.root, "en", "family", self.key, "keep", "Tester", "", TODAY)
        r = rv.apply_review(self.root, "en", "family", self.key, "pending", "", "", TODAY)
        self.assertEqual((r["decision"], r["reviewer"], r["reviewed_on"]), ("pending", "", ""))

    def test_bad_input_is_refused_and_the_file_is_unchanged(self):
        f = self.root / "en" / "family.csv"
        before = f.read_bytes()
        bad = [("maybe", "Tester", "", self.key), ("keep", "", "", self.key), ("keep", "x" * 41, "", self.key), ("keep", "a,b", "", self.key),
               ("keep", "Tester", "line\\nbreak".replace("\\n", "\n"), self.key), ("keep", "Tester", "n" * 301, self.key), ("keep", "Tester", "", "en|ghost|noun")]
        for d, who, note, key in bad:
            with self.assertRaises(rv.ReviewError, msg=(d, who, note[:5], key)):
                rv.apply_review(self.root, "en", "family", key, d, who, note, TODAY)
        self.assertEqual(f.read_bytes(), before)
        self.assertEqual([p.name for p in (self.root / "en").iterdir() if p.name.startswith(".tmp")], [])

    def test_invalid_file_is_not_edited(self):
        f = self.root / "en" / "family.csv"
        f.write_text(f.read_text(encoding="utf-8").replace(",pending,", ",bogus,", 1), encoding="utf-8")
        before = f.read_bytes()
        with self.assertRaisesRegex(rv.ReviewError, "invalid before editing"):
            rv.apply_review(self.root, "en", "family", self.key, "keep", "Tester", "", TODAY)
        self.assertEqual(f.read_bytes(), before)

    def test_path_traversal_in_theme_or_language(self):
        for theme in ("../x", "..", "a/b", "family.csv"):
            with self.assertRaises(rv.ReviewError):
                rv.apply_review(self.root, "en", theme, self.key, "keep", "Tester", "", TODAY)
        with self.assertRaises(rv.ReviewError):
            rv.apply_review(self.root, "../en", "family", self.key, "keep", "Tester", "", TODAY)


class HttpTests(Base):
    def setUp(self):
        super().setUp()
        self.srv = rv.serve(self.root, 0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.shutdown)
        self.addCleanup(self.srv.server_close)

    def call(self, path, data=None, headers=None, host=None):
        h = dict(headers or {})
        if host:
            h["Host"] = host
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=None if data is None else json.dumps(data).encode(), headers=h)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_binds_loopback_only_and_serves_page_and_api(self):
        self.assertEqual(self.srv.server_address[0], "127.0.0.1")
        st, body = self.call("/")
        self.assertEqual(st, 200)
        self.assertIn(b"Nothing is approved until you press Keep", body)
        st, body = self.call("/api/coverage?lang=en")
        self.assertEqual(json.loads(body)["total"]["pending"], 3)

    def test_post_requires_custom_header_and_json_and_loopback_host(self):
        good = {"lang": "en", "theme": "family", "key": self.key, "decision": "keep", "reviewer": "Tester", "note": ""}
        H = {"X-Review": "1", "Content-Type": "application/json"}
        self.assertEqual(self.call("/api/review", good, {"Content-Type": "application/json"})[0], 400)
        self.assertEqual(self.call("/api/review", good, {"X-Review": "1", "Content-Type": "text/plain"})[0], 400)
        self.assertEqual(self.call("/api/review", good, H, host="evil.example")[0], 403)
        self.assertEqual(self.call("/", host="evil.example")[0], 403)
        self.assertEqual(self.row()["decision"], "pending")
        st, _ = self.call("/api/review", good, H)
        self.assertEqual(st, 200)
        self.assertEqual(self.row()["decision"], "keep")
        self.assertEqual(self.call("/api/review", {**good, "decision": "yes"}, H)[0], 400)
        self.assertEqual(self.call("/api/nope")[0], 404)


if __name__ == "__main__":
    unittest.main()
