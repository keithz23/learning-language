"""Content track: draft reading passages, per-facet review, assembly into reading packs, and the review server's reading routes."""
import datetime
import json
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from etl import content as ct, review as rv
from etl.cli import main
from etl.pack import PackError

ROOT = Path(__file__).resolve().parent.parent
REAL = ROOT / "curriculum"
DICT = ROOT / "processed" / "phase0-real-device" / "20261219"
TODAY = datetime.date(2026, 12, 19)
REF = {"packId": "phase0-real", "minPackVersion": "20261219", "schemaVersion": 2}


class Shipped(unittest.TestCase):
    """The committed starter drafts."""
    def test_inventory(self):
        for lang in ("en", "zh"):
            slugs = ct.list_slugs(REAL, lang)
            self.assertEqual(len(slugs), 10, lang)
            for s in slugs:
                d = ct.load(REAL, lang, s)
                self.assertEqual(ct.validate(d), [], s)
                self.assertEqual(len(d["questions"]), 4, s)
                self.assertEqual({q["kind"] for q in d["questions"]}, {"mcq", "tf", "vocab", "cloze"}, s)
                self.assertEqual(d["generation"]["method"], "ai-assisted-original")
                self.assertEqual(ct.overall(d), "pending", f"{s}: generated drafts must ship pending")
                self.assertTrue(all(v.get("lexemeRef") for v in d["vocab"]), s)

    def test_coverage_counts_no_approved(self):
        c = ct.coverage(REAL)
        self.assertEqual((c["total"]["drafts"], c["total"]["approved"]), (20, 0))

    @unittest.skipUnless(DICT.exists(), "needs the real device dictionary")
    def test_every_reference_resolves(self):
        for d in ct.load_all(REAL):
            self.assertEqual(ct.check_refs(d, DICT), [], d["slug"])


class Base(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        for s in ("en-my-morning", "en-my-family"):
            self.put(ct.load(REAL, "en", s))
        self.put(ct.load(REAL, "zh", "zh-my-family"))

    def put(self, d):
        ct.save(self.root, d)

    def approve_all(self, lang, slug, who="Tester"):
        for f in ct.FACETS:
            ct.apply_facet(self.root, lang, slug, f, "approved", who, today=TODAY)


class Validation(Base):
    def test_rejects_official_looking_label_missing_translation_and_bad_cloze(self):
        d = ct.load(self.root, "en", "en-my-morning")
        for mutate, frag in [
            (lambda x: x.update(levelLabel="A1"), "level must be"),
            (lambda x: x["paragraphs"][0][0].pop("vi"), "Vietnamese translation"),
            (lambda x: x["questions"][3]["choices"][0].update(correct=False), "cloze"),
            (lambda x: x.update(generation={"method": "ai-assisted-original", "tool": "t", "date": "2026-12-19"}), "generation.note"),
            (lambda x: x["vocab"].append({"surface": "zebra", "headword": "zebra"}), "does not occur"),
            (lambda x: x["reviews"]["text"].update(status="approved"), "needs the reviewer's name"),
            (lambda x: x["reviews"]["vocab"].update(by="Someone"), "pending must not carry"),
            (lambda x: x.update(extra=1), "unknown keys"),
            (lambda x: x.update(audio={"status": "ready"}), "audio"),
        ]:
            x = ct.copy_of(d)
            mutate(x)
            self.assertTrue(any(frag in p for p in ct.validate(x)), frag)

    def test_save_refuses_invalid_and_leaves_file_untouched(self):
        d = ct.load(self.root, "en", "en-my-morning")
        before = (self.root / "reading/en/en-my-morning.json").read_text(encoding="utf-8")
        d["levelLabel"] = "C2"
        with self.assertRaises(ct.ContentError):
            ct.save(self.root, d)
        self.assertEqual(before, (self.root / "reading/en/en-my-morning.json").read_text(encoding="utf-8"))


class Review(Base):
    def test_decision_needs_a_name_and_pending_clears_it(self):
        with self.assertRaises(ct.ContentError):
            ct.apply_facet(self.root, "en", "en-my-morning", "text", "approved", "")
        d = ct.apply_facet(self.root, "en", "en-my-morning", "text", "approved", "Dana", "ok", TODAY)
        self.assertEqual(d["reviews"]["text"]["by"], "Dana")
        self.assertEqual(ct.overall(d), "in-review")
        d = ct.apply_facet(self.root, "en", "en-my-morning", "text", "pending", "")
        self.assertEqual((d["reviews"]["text"]["by"], ct.overall(d)), ("", "pending"))

    def test_overall_states(self):
        d = ct.load(self.root, "en", "en-my-morning")
        d = ct.apply_facet(self.root, "en", "en-my-morning", "labels", "needs-correction", "Dana", "", TODAY)
        self.assertEqual(ct.overall(d), "needs-correction")
        d = ct.apply_facet(self.root, "en", "en-my-morning", "source", "rejected", "Dana", "", TODAY)
        self.assertEqual(ct.overall(d), "rejected")

    def test_edit_resets_only_the_touched_facets_and_needs_a_name(self):
        self.approve_all("en", "en-my-morning")
        with self.assertRaises(ct.ContentError):
            ct.apply_edit(self.root, "en", "en-my-morning", {"sentences": [{"i": 0, "field": "vi", "value": "x"}]}, "")
        d = ct.apply_edit(self.root, "en", "en-my-morning", {"sentences": [{"i": 0, "field": "vi", "value": "Tôi dậy lúc bảy giờ."}]}, "Dana", TODAY)
        self.assertEqual(d["reviews"]["translation"]["status"], "pending")
        self.assertEqual(d["reviews"]["text"]["status"], "approved")
        self.assertEqual(d["paragraphs"][0][0]["vi"], "Tôi dậy lúc bảy giờ.")
        d = ct.apply_edit(self.root, "en", "en-my-morning", {"questions": [{"i": 0, "field": "explanation", "value": "Better."}]}, "Dana")
        self.assertEqual(d["reviews"]["questions"]["status"], "pending")
        with self.assertRaises(ct.ContentError):
            ct.apply_edit(self.root, "en", "en-my-morning", {"fields": {"generation": {}}}, "Dana")

    def test_edit_that_breaks_a_question_is_refused(self):
        with self.assertRaises(ct.ContentError):
            ct.apply_edit(self.root, "en", "en-my-morning", {"questions": [{"i": 3, "field": "prompt", "value": "no blank here"}]}, "Dana")


class Assemble(Base):
    def spec(self, **kw):
        return ct.assemble(ct.load_all(self.root), pack_id="reading-original", pack_version="20261219", dictionary_ref=REF, today=TODAY, **kw)

    def test_production_excludes_everything_not_fully_approved(self):
        spec, inc, skipped = self.spec()
        self.assertEqual((inc, len(spec["passages"])), ([], 0))
        self.approve_all("en", "en-my-morning", "Dana")
        ct.apply_facet(self.root, "en", "en-my-family", "text", "approved", "Dana", "", TODAY)  # one facet only
        spec, inc, skipped = self.spec()
        self.assertEqual(inc, ["en-my-morning"])
        self.assertIn("not approved", skipped["en-my-family"])
        p = spec["passages"][0]
        self.assertEqual((p["review"]["by"], p["review"]["on"]), ("Dana", "2026-12-19"))
        self.assertEqual(p["paragraphs"][0][0]["translation"], {"text": "Tôi thức dậy lúc bảy giờ.", "lang": "vi", "evidence": "reviewed"})
        self.assertFalse(spec["fixture"])

    def test_preview_is_labelled_unreviewed_fixture_and_skips_rejected(self):
        ct.apply_facet(self.root, "zh", "zh-my-family", "text", "rejected", "Dana", "", TODAY)
        spec, inc, skipped = self.spec(preview=True)
        self.assertEqual(sorted(inc), ["en-my-family", "en-my-morning"])
        self.assertEqual(skipped["zh-my-family"], "rejected")
        self.assertTrue(spec["fixture"] and spec["redistributable"] is False)
        self.assertTrue(spec["passages"][0]["review"]["by"].startswith("UNREVIEWED"))
        self.assertIn("UNREVIEWED", spec["sourceReleases"][0]["license"])

    def test_unresolved_reference_blocks_a_passage(self):
        d = ct.load(self.root, "en", "en-my-morning")
        d["vocab"][0].pop("lexemeRef")
        ct.save(self.root, d)
        self.approve_all("en", "en-my-morning")
        _, inc, skipped = self.spec()
        self.assertEqual(inc, [])
        self.assertIn("unresolved", skipped["en-my-morning"])

    @unittest.skipUnless(DICT.exists(), "needs the real device dictionary")
    def test_cli_build_production_refuses_then_builds_and_preview_never_passes_require_real(self):
        store = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, store, ignore_errors=True)
        base = ["content", "build", "--root", str(self.root), "--dictionary", str(DICT), "--store", str(store), "--pack-version", "20261219"]
        self.assertEqual(main(base), 3)  # nothing approved
        self.approve_all("en", "en-my-morning", "Dana")
        self.assertEqual(main(base), 0)
        pack = store / "reading-original" / "20261219"
        self.assertEqual(main(["validate-reading", str(pack), "--dictionary", str(DICT), "--require-real"]), 0)
        self.assertEqual(main(base + ["--preview", "--pack-id", "reading-draft-preview"]), 0)
        self.assertNotEqual(main(["validate-reading", str(store / "reading-draft-preview" / "20261219"), "--require-real"]), 0)


class Server(Base):
    def setUp(self):
        super().setUp()
        self.srv = rv.serve(self.root, 0)
        self.t = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.t.start()
        self.addCleanup(lambda: (self.srv.shutdown(), self.srv.server_close()))
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def get(self, path):
        with urllib.request.urlopen(self.base + path) as r:
            return json.loads(r.read())

    def post(self, path, body, headers=None):
        h = {"Content-Type": "application/json", "X-Review": "1", **(headers or {})}
        req = urllib.request.Request(self.base + path, json.dumps(body).encode(), h, method="POST")
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_list_passage_review_and_edit(self):
        self.assertEqual({p["slug"] for p in self.get("/api/rd/list?lang=en")}, {"en-my-morning", "en-my-family"})
        self.assertEqual(self.get("/api/rd/coverage")["languages"]["zh"]["drafts"], 1)
        d = self.get("/api/rd/passage?lang=en&slug=en-my-morning")
        self.assertEqual(d["draft"]["title"], "My morning")
        code, r = self.post("/api/rd/review", {"lang": "en", "slug": "en-my-morning", "facet": "text", "decision": "approved", "reviewer": "", "note": ""})
        self.assertEqual(code, 400)
        code, r = self.post("/api/rd/review", {"lang": "en", "slug": "en-my-morning", "facet": "text", "decision": "approved", "reviewer": "Dana", "note": "good"})
        self.assertEqual((code, r["overall"]), (200, "in-review"))
        code, r = self.post("/api/rd/edit", {"lang": "en", "slug": "en-my-morning", "reviewer": "Dana", "patch": {"sentences": [{"i": 0, "field": "text", "value": "I wake up at seven."}]}})
        self.assertEqual(code, 200)
        self.assertEqual(ct.load(self.root, "en", "en-my-morning")["reviews"]["text"]["status"], "pending")
        self.assertEqual(self.post("/api/rd/edit", {"lang": "en", "slug": "nope", "reviewer": "Dana", "patch": {}})[0], 400)

    def test_csrf_and_path_guards(self):
        self.assertEqual(self.post("/api/rd/review", {}, {"X-Review": "0"})[0], 400)
        self.assertEqual(self.post("/api/rd/other", {})[0], 400)
        self.assertEqual(self.post("/api/rd/review", {"lang": "en", "slug": "../x", "facet": "text", "decision": "approved", "reviewer": "Dana"})[0], 400)
        self.assertIn(b"Reading passages review", urllib.request.urlopen(self.base + "/reading").read())


if __name__ == "__main__":
    unittest.main()
