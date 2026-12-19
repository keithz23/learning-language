import copy
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import units as cu
from etl import grammar as gram
from etl.pack import PackError

CTX = cu.Ctx(concepts={"en.present-simple": {"mcq-1", "fill-1", "order-1", "error-fix-1", "transform-1"}, "en.articles": {"mcq-1"},
                       "zh.shi-copula": {"mcq-1", "fill-1", "order-1", "error-fix-1"}},
             approved_concepts={"en.present-simple"}, passages={"en-my-family", "zh-my-family"})
DIC = {"packId": "dict", "minPackVersion": "1"}
P = {"status": "pending", "by": "", "on": "", "note": "", "hash": ""}


def unit(lang="en", name="intro", order=1, pre=(), level_order=1, label="Foundation 1"):
    pfx = lang
    words = [{"surface": f"w{i}", "headword": f"w{i}", "lexemeRef": f"lex-{lang}-{i}"} for i in range(8)]
    concept = f"{lang}.present-simple" if lang == "en" else "zh.shi-copula"
    passage = f"{lang}-my-family"
    u = {"slug": f"{lang}-{name}", "language": lang, "unitKey": f"{lang}.{name}", "title": "Intro", "titleVi": "Giới thiệu", "order": order,
         "goal": {"key": f"{pfx}.goal-everyday", "title": "Everyday", "titleVi": "Hằng ngày", "summaryVi": "Mục tiêu"},
         "path": {"key": f"{pfx}.path-foundation", "title": "Foundation", "titleVi": "Nền tảng", "summaryVi": "Lộ trình"},
         "level": {"key": f"{pfx}.level-{label[-1]}", "title": label, "titleVi": "Nền tảng", "label": label, "order": level_order},
         "prerequisites": list(pre), "objectives": ["Mục tiêu một", "Mục tiêu hai"], "noteLocal": "Ghi chú Đài Loan" if lang == "zh" else None,
         "lessons": [{"key": "l1", "title": "Words", "titleVi": "Từ", "activities": [
             {"key": "words", "kind": "vocab", "titleVi": "Học từ", "estMinutes": 6, "words": words},
             {"key": "g1", "kind": "grammar", "titleVi": "Ngữ pháp", "estMinutes": 8, "concept": concept}]},
             {"key": "l2", "title": "Use", "titleVi": "Dùng", "activities": [
                 {"key": "r1", "kind": "reading", "titleVi": "Đọc", "estMinutes": 6, "passage": passage},
                 {"key": "s1", "kind": "speaking", "titleVi": "Nói", "estMinutes": 5, "prompt": "Say hi.", "promptVi": "Chào.", "checklistVi": ["a", "b"], "modelExamples": ["Hi."]}]}],
         "assessment": {"passPct": 70, "criteriaVi": ["Tiêu chí một", "Tiêu chí hai"],
                        "items": [{"concept": concept, "exercise": "mcq-1"}, {"concept": concept, "exercise": "fill-1"}, {"concept": concept, "exercise": "order-1"}, {"selfCheck": "Tôi nói được"}]},
         "generation": {"method": "ai-assisted-original", "date": "2026-12-20", "note": "draft"}, "source": "project-original-drafts", "license": "x", "attribution": "y",
         "reviews": {f: dict(P) for f in cu.FACETS}}
    return u


def approve_all(d):
    for f in cu.FACETS:
        d["reviews"][f] = {"status": "approved", "by": "Reviewer", "on": "2026-12-21", "note": "", "hash": cu.facet_hash(d, f)}
    return d


class DraftRules(unittest.TestCase):
    def test_valid_units(self):
        self.assertEqual(cu.validate_draft(unit(), CTX), [])
        self.assertEqual(cu.validate_draft(unit("zh", "intro"), CTX), [])

    def bad(self, mutate, needle, lang="en"):
        d = unit(lang)
        mutate(d)
        probs = cu.validate_draft(d, CTX)
        self.assertTrue(any(needle in p for p in probs), probs)

    def test_refusals(self):
        self.bad(lambda d: d.update(extra=1), "unknown field")
        self.bad(lambda d: d["level"].update(label="B1"), "level.label")
        self.bad(lambda d: d.update(title="CEFR B1 intro"), "official-level")
        self.bad(lambda d: d["lessons"][0]["activities"][1].update(concept="en.nope"), "does not exist")
        self.bad(lambda d: d["lessons"][1]["activities"][0].update(passage="en-nope"), "not in the reading pack")
        self.bad(lambda d: d["assessment"]["items"].__setitem__(0, {"concept": "en.articles", "exercise": "mcq-1"}), "not taught in this unit")
        self.bad(lambda d: d["assessment"]["items"].__setitem__(0, {"concept": "en.present-simple", "exercise": "zzz"}), "does not exist")
        self.bad(lambda d: d["assessment"].update(items=[{"selfCheck": "a"}] * 3), "at least 3 machine-graded")
        self.bad(lambda d: d["lessons"][1]["activities"].pop(1), "combines vocabulary")
        self.bad(lambda d: d["lessons"][0]["activities"][0].update(words=d["lessons"][0]["activities"][0]["words"][:3]), "6-20 words")
        self.bad(lambda d: d.update(slug="en-other"), "slug must equal")
        self.bad(lambda d: d["reviews"].pop("assessment"), "reviews must have")
        self.bad(lambda d: d.update(noteLocal=None), "noteLocal", lang="zh")
        self.bad(lambda d: d["lessons"][0].update(titleVi="这个"), "Simplified-only", lang="zh")

    def test_speaking_needs_checklist_and_models(self):
        self.bad(lambda d: d["lessons"][1]["activities"][1].pop("checklistVi"), "needs prompt")

    def test_set_rules(self):
        a, b = unit(name="a", order=1), unit(name="b", order=2, pre=["en.a"])
        self.assertEqual(cu.validate_set([a, b]), [])
        self.assertTrue(any("must come earlier" in p for p in cu.validate_set([unit(name="a", order=1, pre=["en.b"]), unit(name="b", order=2)])))
        self.assertTrue(any("does not exist" in p for p in cu.validate_set([unit(name="a", pre=["en.zz"])])))
        self.assertTrue(any("share order" in p for p in cu.validate_set([unit(name="a", order=1), unit(name="b", order=1)])))
        c = unit(name="b", order=2)
        c["path"]["title"] = "Different"
        self.assertTrue(any("defined differently" in p for p in cu.validate_set([a, c])))
        self.assertTrue(any("duplicate unitKey" in p for p in cu.validate_set([a, copy.deepcopy(a)])))


class Review(unittest.TestCase):
    def test_hash_binds_and_edit_voids(self):
        d = unit()
        self.assertEqual(cu.overall(d), "pending")
        approve_all(d)
        self.assertEqual(cu.overall(d), "approved")
        d["objectives"][0] = "Mục tiêu đã sửa"
        self.assertEqual(cu.facet_status(d, "objectives"), "pending")
        self.assertEqual(cu.overall(d), "in-review")
        self.assertEqual(cu.facet_status(d, "activities"), "approved")

    def test_lexeme_ref_not_hashed_but_words_are(self):
        d = approve_all(unit())
        d["lessons"][0]["activities"][0]["words"][0]["lexemeRef"] = "other"
        self.assertEqual(cu.facet_status(d, "vocab"), "approved")
        d["lessons"][0]["activities"][0]["words"][0]["surface"] = "changed"
        self.assertEqual(cu.facet_status(d, "vocab"), "pending")
        self.assertEqual(cu.facet_status(d, "activities"), "approved", "words are covered by the vocab facet only")

    def test_apply_facet_roundtrip(self):
        root = Path(tempfile.mkdtemp())
        try:
            cu.save(root, unit(), CTX)
            d = cu.apply_facet(root, "en", "en-intro", "objectives", "approved", "Dana")
            self.assertEqual(cu.facet_status(d, "objectives"), "approved")
            with self.assertRaises(cu.CurriculumError):
                cu.apply_facet(root, "en", "en-intro", "objectives", "approved", "")
            with self.assertRaises(cu.CurriculumError):
                cu.apply_facet(root, "en", "en-intro", "nope", "approved", "Dana")
        finally:
            shutil.rmtree(root)

    def test_vocab_approval_needs_resolved_words(self):
        root = Path(tempfile.mkdtemp())
        try:
            d = unit()
            del d["lessons"][0]["activities"][0]["words"][0]["lexemeRef"]
            cu.save(root, d, CTX)
            with self.assertRaises(cu.CurriculumError):
                cu.apply_facet(root, "en", "en-intro", "vocab", "approved", "Dana")
        finally:
            shutil.rmtree(root)


class Pack(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def build(self, drafts, **kw):
        kw.setdefault("fixture", True)
        return cu.build_pack(self.tmp, drafts, pack_id="cur-test", pack_version="1", dictionary_ref=DIC, ctx=CTX, **kw)

    def test_preview_pack_builds_validates_and_labels(self):
        a, b = unit(name="a", order=1), unit("zh", "a", 1)
        out = self.build([a, b])
        rep = cu.validate_pack(out)
        self.assertEqual((rep["units"], rep["languages"], rep["fixture"]), (2, ["en", "zh"], True))
        con = sqlite3.connect(out / "curriculum.sqlite")
        self.assertEqual({r[0] for r in con.execute("SELECT review_status FROM unit")}, {"preview"})
        self.assertEqual(con.execute("SELECT COUNT(*) FROM activity_word").fetchone()[0], 16)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM assessment_item WHERE kind='exercise'").fetchone()[0], 6)
        self.assertEqual(con.execute("SELECT est_minutes FROM unit WHERE unit_key='en.a'").fetchone()[0], 25)
        m = json.loads((out / "manifest.json").read_text())
        self.assertEqual(sorted(m), sorted(["formatVersion", "packKind", "schemaVersion", "packId", "packVersion", "languages", "fixture", "redistributable", "dictionaryPack", "readingPack", "grammarPack", "artifacts"]))

    def test_production_refuses_unreviewed_and_accepts_approved(self):
        with self.assertRaises(PackError):
            self.build([unit()], fixture=False)
        out = self.build([approve_all(unit())], fixture=False)
        self.assertFalse(cu.validate_pack(out)["fixture"])
        d = approve_all(unit(name="z"))
        d["objectives"][0] = "edited after approval"
        with self.assertRaises(PackError):
            cu.build_pack(self.tmp, [d], pack_id="cur-test2", pack_version="1", fixture=False, dictionary_ref=DIC, ctx=CTX)

    def test_unresolved_word_refused(self):
        d = unit()
        del d["lessons"][0]["activities"][0]["words"][0]["lexemeRef"]
        with self.assertRaises(PackError):
            self.build([d])

    def test_tampering_is_detected(self):
        out = self.build([unit()])
        db = out / "curriculum.sqlite"
        con = sqlite3.connect(db)
        con.execute("UPDATE unit SET review_status='approved', reviewed_by='x', reviewed_on='2026-12-21'")
        con.commit()
        con.close()
        with self.assertRaises(PackError) as e:
            cu.validate_pack(out)
        self.assertIn("hash", str(e.exception))
        # fix the hash: a production claim inside a fixture pack is still caught by the content rules? (fixture packs may hold approved units) -> schema/meta intact
        m = json.loads((out / "manifest.json").read_text())
        from etl.hashing import sha256_file
        m["artifacts"][0]["sha256"] = sha256_file(db)
        m["fixture"] = False
        (out / "manifest.json").write_text(json.dumps(m))
        with self.assertRaises(PackError):
            cu.validate_pack(out)

    def test_foreign_extra_file_and_bad_manifest(self):
        out = self.build([unit()])
        (out / "notes.txt").write_text("x")
        with self.assertRaises(PackError):
            cu.validate_pack(out)
        (out / "notes.txt").unlink()
        m = json.loads((out / "manifest.json").read_text())
        m["packKind"] = "grammar"
        (out / "manifest.json").write_text(json.dumps(m))
        with self.assertRaises(PackError):
            cu.validate_pack(out)

    def test_assemble_drops_units_whose_prerequisite_or_grammar_is_not_approved(self):
        root = self.tmp / "drafts"
        a = approve_all(unit(name="a", order=1))
        b = approve_all(unit(name="b", order=2, pre=["en.a"]))
        b["lessons"][0]["activities"][1]["concept"] = "en.articles"  # approved unit, but its grammar is a draft
        b["assessment"]["items"] = [{"concept": "en.articles", "exercise": "mcq-1"}] * 1 + [{"selfCheck": "x"}] * 3
        b["assessment"]["items"] = [{"concept": "en.articles", "exercise": "mcq-1"}, {"selfCheck": "x"}, {"selfCheck": "y"}]
        for d in (a,):
            cu.save(root, d, CTX)
        cu.save(root, unit(name="c", order=3, pre=["en.a"]), CTX)
        drafts, included, skipped = cu.assemble(root, ctx=CTX)
        self.assertEqual(included, ["en/en-a"])
        self.assertTrue(any("en-c" in s for s in skipped))
        d2, inc2, _ = cu.assemble(root, preview=True, ctx=CTX)
        self.assertEqual(sorted(inc2), ["en/en-a", "en/en-c"])

    def test_cross_pack_reference_check_against_packs(self):
        out = self.build([unit()])
        # a grammar pack that lacks the referenced concept
        gdir = self.tmp / "g"
        gdir.mkdir()
        gcon = sqlite3.connect(gdir / "grammar.sqlite")
        gcon.executescript("CREATE TABLE concept(id TEXT); CREATE TABLE exercise(id TEXT);")
        gcon.commit()
        gcon.close()
        with self.assertRaises(PackError) as e:
            cu.validate_pack(out, grammar_pack_dir=gdir)
        self.assertIn("grammar reference", str(e.exception))
        gcon = sqlite3.connect(gdir / "grammar.sqlite")
        gcon.execute("INSERT INTO concept VALUES(?)", (gram.concept_id("en.present-simple"),))
        for ex in ("mcq-1", "fill-1", "order-1"):
            gcon.execute("INSERT INTO exercise VALUES(?)", (gram.exercise_id("en.present-simple", ex),))
        gcon.commit()
        gcon.close()
        self.assertEqual(cu.validate_pack(out, grammar_pack_dir=gdir)["grammarRefs"], "checked")


class Routes(unittest.TestCase):
    def test_curriculum_review_routes_serve_and_record_only_named_decisions(self):
        import threading
        import urllib.error
        import urllib.request
        from etl import review as rv
        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        cu.save(root, unit(), CTX)
        srv = rv.serve(root, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        get = lambda u: urllib.request.urlopen(base + u)
        lst = json.load(get("/api/cu/list?lang=en"))
        self.assertEqual((lst[0]["slug"], lst[0]["overall"], lst[0]["activities"]), ("en-intro", "pending", 4))
        self.assertIn(b"Curriculum unit review", get("/curriculum").read())
        dr = json.load(get("/api/cu/draft?lang=en&slug=en-intro"))
        self.assertEqual(dr["draft"]["unitKey"], "en.intro")
        self.assertTrue(any("does not exist" in p for p in dr["problems"]), "no grammar drafts here, so the reference check reports it")
        self.assertTrue(any(not r["ok"] for r in dr["refs"]))
        post = lambda b, hdr=True: urllib.request.urlopen(urllib.request.Request(base + "/api/cu/review", json.dumps(b).encode(), {"Content-Type": "application/json", **({"X-Review": "1"} if hdr else {})}))
        with self.assertRaises(urllib.error.HTTPError) as e:
            post({"lang": "en", "slug": "en-intro", "facet": "objectives", "decision": "approved", "reviewer": ""})
        self.assertEqual(e.exception.code, 400)
        with self.assertRaises(urllib.error.HTTPError):
            post({"lang": "en", "slug": "en-intro", "facet": "objectives", "decision": "approved", "reviewer": "Linh"}, hdr=False)
        r = json.load(post({"lang": "en", "slug": "en-intro", "facet": "objectives", "decision": "approved", "reviewer": "Linh"}))
        self.assertEqual(r["overall"], "in-review")
        with self.assertRaises(urllib.error.HTTPError):
            get("/api/cu/draft?lang=en&slug=..%2Fx")


class CommittedDrafts(unittest.TestCase):
    def test_committed_units_are_valid_and_none_is_approved(self):
        root = Path(__file__).resolve().parent.parent / "curriculum"
        drafts = cu.load_all(root)
        ctx = cu.context(root)
        for d in drafts:
            self.assertEqual(cu.validate_draft(d, ctx), [], d["slug"])
            self.assertFalse(cu.is_approved(d), f"{d['slug']} must not be approved without a human review")
        self.assertEqual(cu.validate_set(drafts), [])


if __name__ == "__main__":
    unittest.main()
