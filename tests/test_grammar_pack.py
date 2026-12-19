"""Grammar drafts and packs (Phase 10 slices A and G): draft rules, review hashes, builder, validator, production/preview rules, review routes."""
import copy
import datetime
import hashlib
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import grammar as gr
from etl.pack import PackError

ROOT = Path(__file__).resolve().parent.parent
CUR = ROOT / "curriculum"
TODAY = datetime.date(2026, 12, 20)
DREF = {"packId": "dictionary-real", "minPackVersion": "20261219"}


def template(lang="en") -> dict:
    d = json.loads((CUR / "grammar" / "en" / "en-articles.json").read_text(encoding="utf-8"))
    d["prerequisites"] = []
    d["passages"] = []
    for v in d["vocab"]:
        v["lexemeRef"] = "00000000-0000-5000-8000-" + hashlib.sha1(v["surface"].encode()).hexdigest()[:12]
    if lang == "zh":
        d.update(slug="zh-test", language="zh", conceptKey="zh.test", noteLocal="Ghi chú dùng ở Đài Loan.", title="測試", titleVi="Thử")
        d["examples"] = [{"text": "我有一本書。", "vi": "Tôi có một quyển sách.", "polarity": "positive"}] * 2 + [{"text": "我有書本。", "vi": "Sai", "polarity": "negative"}]
        d["mistakes"] = [{"wrong": "我有書。", "right": "我有一本書。", "whyVi": "Cần lượng từ.", "tag": "measure-word"}]
        d["pattern"] = "我有 + 一本書"
        d["context"] = {"text": "我有一本書。", "vi": "Tôi có một quyển sách."}
        d["exercises"] = [
            {"key": "e1", "type": "fill", "stage": "guided", "prompt": "我有一____書。", "answers": ["本"], "explanationVi": "Sách dùng lượng từ 本."},
            {"key": "e2", "type": "mcq", "stage": "guided", "prompt": "一____杯子", "choices": [{"text": "個", "correct": True}, {"text": "本", "correct": False}], "explanationVi": "Cái ly dùng 個."},
            {"key": "e3", "type": "order", "stage": "recall", "prompt": "排列", "tokens": ["書", "有", "我", "一本"], "answers": [["我", "有", "一本", "書"]], "explanationVi": "Chủ ngữ + 有 + tân ngữ."},
            {"key": "e4", "type": "error-fix", "stage": "recall", "prompt": "改錯", "sentence": "我有書三。", "answers": ["我有三本書。"], "explanationVi": "Số + lượng từ + danh từ."},
            {"key": "e5", "type": "construct", "stage": "application", "prompt": "用「有」造句", "selfAssess": True, "modelAnswers": ["我有一隻貓。"], "checklistVi": "Có lượng từ.", "explanationVi": "Câu mở."},
        ]
        d["vocab"] = []
    return d


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.root = self.tmp / "cur"
        self.store = self.tmp / "store"
        self.store.mkdir()

    def put(self, d):
        gr.save(self.root, d)
        return d

    def approve_all(self, d):
        for f in gr.FACETS:
            gr.apply_facet(self.root, d["language"], d["slug"], f, "approved", "Linh", today=TODAY)
        return gr.load(self.root, d["language"], d["slug"])

    def build(self, drafts, **kw):
        kw.setdefault("fixture", False)
        return gr.build_grammar_pack(self.store, drafts, pack_id=kw.pop("pack_id", "grammar-test"), pack_version="1", dictionary_ref=DREF, **kw)


class DraftRules(unittest.TestCase):
    def bad(self, mutate, needle, lang="en"):
        d = template(lang)
        mutate(d)
        probs = gr.validate_draft(d)
        self.assertTrue(any(needle in p for p in probs), f"{needle!r} not in {probs}")

    def test_the_reference_drafts_are_valid(self):
        self.assertEqual(gr.validate_draft(template()), [])
        self.assertEqual(gr.validate_draft(template("zh")), [])

    def test_official_level_wording_is_refused_anywhere(self):
        self.bad(lambda d: d["objectives"].append("Đạt trình độ CEFR B1"), "official-level wording")
        self.bad(lambda d: d.update(levelLabel="B1"), "levelLabel")
        self.bad(lambda d: d["rules"][0].update(vi="Theo TOEIC thì…"), "official-level wording")

    def test_structure_minimums(self):
        self.bad(lambda d: d.update(exercises=d["exercises"][:4]), "at least 5 exercises")
        self.bad(lambda d: [e.update(stage="guided") for e in d["exercises"]], "all three stages")
        self.bad(lambda d: d.update(examples=d["examples"][:2]), "at least 3")
        self.bad(lambda d: d.update(mistakes=[]), "mistakes")
        self.bad(lambda d: d.update(conceptKey="zh.articles"), "conceptKey")
        self.bad(lambda d: d.update(prerequisites=["en.articles"]), "prerequisites")
        self.bad(lambda d: d.update(bogus=1), "unknown field")

    def test_exercise_shapes(self):
        ex = lambda d, k: next(e for e in d["exercises"] if e["key"] == k)
        self.bad(lambda d: ex(d, "a-an-1")["choices"][1].update(correct=True), "exactly one choice")
        self.bad(lambda d: ex(d, "a-an-2").update(prompt="He wants ____ ____ umbrella."), "exactly one blank")
        self.bad(lambda d: ex(d, "a-an-2").update(answers=[]), "answers")
        self.bad(lambda d: ex(d, "order-1").update(answers=[["She", "has", "an", "car"]]), "exactly the given tokens")
        self.bad(lambda d: ex(d, "error-id-1").update(wrong=[9]), "indices")
        self.bad(lambda d: ex(d, "error-fix-1").update(answers=["I need a water."]), "also listed as an accepted answer")
        self.bad(lambda d: ex(d, "a-an-1").update(selfAssess=True), "only transform and construct")
        self.bad(lambda d: ex(d, "construct-1").update(checklistVi=""), "checklistVi")
        self.bad(lambda d: ex(d, "a-an-1").update(explanationVi=""), "explanationVi")
        self.bad(lambda d: ex(d, "match-1")["pairs"][1].update(left="an hour"), "unique")

    def test_simplified_characters_and_missing_taiwan_note_are_refused_in_chinese(self):
        self.bad(lambda d: d["examples"][0].update(text="我有一个书。"), "Simplified-only", "zh")
        self.bad(lambda d: d["exercises"][0].update(answers=["本", "个"]), "Simplified-only", "zh")
        self.bad(lambda d: d.pop("noteLocal"), "noteLocal", "zh")

    def test_set_rules(self):
        a, b = template(), template()
        b.update(slug="en-two", conceptKey="en.two", prerequisites=["en.articles"])
        self.assertEqual(gr.validate_set([a, b]), [])
        a2 = copy.deepcopy(a)
        a2["prerequisites"] = ["en.two"]
        self.assertTrue(any("cycle" in p for p in gr.validate_set([a2, b])))
        b["prerequisites"] = ["en.missing"]
        self.assertTrue(any("does not exist" in p for p in gr.validate_set([a, b])))
        self.assertTrue(any("duplicate" in p for p in gr.validate_set([a, copy.deepcopy(a)])))


class Review(Base):
    def test_a_new_draft_is_pending_and_an_edit_voids_an_approval(self):
        d = self.put(template())
        self.assertEqual(gr.overall(d), "pending")
        d = self.approve_all(d)
        self.assertEqual(gr.overall(d), "approved")
        d["exercises"][1]["answers"] = ["an", "a"]  # edited after review
        gr.save(self.root, d)
        d = gr.load(self.root, "en", "en-articles")
        self.assertEqual(gr.facet_status(d, "exercises"), "pending")
        self.assertEqual(gr.overall(d), "in-review")
        self.assertEqual(gr.facet_status(d, "explanation"), "approved")

    def test_resolving_a_reference_does_not_void_the_vocab_approval(self):
        d = self.put(template())
        d = self.approve_all(d)
        d["vocab"][0]["lexemeRef"] = "11111111-1111-5111-8111-111111111111"
        gr.save(self.root, d)
        self.assertEqual(gr.facet_status(gr.load(self.root, "en", "en-articles"), "vocab"), "approved")

    def test_only_a_named_person_can_approve_and_vocab_needs_resolved_words(self):
        d = self.put(template())
        with self.assertRaisesRegex(gr.GrammarError, "name"):
            gr.apply_facet(self.root, "en", d["slug"], "explanation", "approved", "", today=TODAY)
        with self.assertRaisesRegex(gr.GrammarError, "name"):
            gr.apply_facet(self.root, "en", d["slug"], "explanation", "approved", "bad/name", today=TODAY)
        d["vocab"][0].pop("lexemeRef")
        gr.save(self.root, d)
        with self.assertRaisesRegex(gr.GrammarError, "resolved"):
            gr.apply_facet(self.root, "en", d["slug"], "vocab", "approved", "Linh", today=TODAY)
        with self.assertRaises(gr.GrammarError):
            gr.apply_facet(self.root, "en", d["slug"], "nonsense", "approved", "Linh")

    def test_the_committed_drafts_are_valid_and_none_is_approved(self):
        drafts = gr.load_all(CUR)
        self.assertEqual(gr.validate_set(drafts), [])
        for d in drafts:
            self.assertEqual(gr.validate_draft(d), [], d["slug"])
            self.assertNotEqual(gr.overall(d), "approved", f"{d['slug']}: nothing is reviewed yet; do not approve content without a named reviewer")
            self.assertEqual(d["generation"]["method"], "ai-assisted-original")


class Packs(Base):
    def test_production_refuses_unreviewed_and_preview_builds_a_labelled_fixture(self):
        d = template()
        with self.assertRaisesRegex(PackError, "not fully approved"):
            self.build([d])
        p = self.build([d], fixture=True)
        m = json.loads((p / "manifest.json").read_text())
        self.assertEqual((m["packKind"], m["fixture"], m["languages"], m["readingPack"]), ("grammar", True, ["en"], None))
        rep = gr.validate_grammar_pack(p)
        self.assertEqual((rep["concepts"], rep["exercises"], rep["fixture"]), (1, 8, True))
        with self.assertRaisesRegex(PackError, "fixture"):
            gr.validate_grammar_pack(p, require_real=True)
        con = sqlite3.connect(p / "grammar.sqlite")
        self.assertEqual(con.execute("SELECT review_status, reviewed_by FROM concept").fetchone(), ("preview", None))

    def test_approved_concepts_build_a_production_pack(self):
        d = self.approve_all(self.put(template()))
        p = self.build([d])
        rep = gr.validate_grammar_pack(p, require_real=True)
        self.assertEqual((rep["concepts"], rep["fixture"]), (1, False))
        con = sqlite3.connect(p / "grammar.sqlite")
        self.assertEqual(con.execute("SELECT review_status, reviewed_by, reviewed_on, level_label FROM concept").fetchone(), ("approved", "Linh", "2026-12-20", "Foundation 1"))
        self.assertEqual(con.execute("SELECT id FROM concept").fetchone()[0], gr.concept_id("en.articles"))
        self.assertEqual(con.execute("SELECT COUNT(*) FROM exercise WHERE type='construct' AND self_assess=1").fetchone()[0], 1)

    def test_a_concept_edited_after_approval_cannot_enter_a_production_pack(self):
        d = self.approve_all(self.put(template()))
        d["rules"][0]["vi"] = "Đã sửa sau khi duyệt."
        with self.assertRaisesRegex(PackError, "not fully approved"):
            self.build([d])

    def test_unresolved_vocabulary_and_unknown_passages_are_refused(self):
        d = template()
        d["vocab"][0].pop("lexemeRef")
        with self.assertRaisesRegex(PackError, "not resolved"):
            self.build([d], fixture=True)

    def test_prerequisites_stay_inside_the_pack_and_assemble_drops_orphans(self):
        a, b = template(), template()
        b.update(slug="en-two", conceptKey="en.two", prerequisites=["en.articles"])
        self.put(a), self.put(b)
        self.approve_all(a)  # b stays pending
        drafts, included, skipped = gr.assemble(self.root)
        self.assertEqual(included, ["en/en-articles"])
        self.assertIn("en/en-two", skipped)
        gr.apply_facet(self.root, "en", "en-articles", "explanation", "pending", "")  # a no longer fully approved
        drafts, included, _ = gr.assemble(self.root)
        self.assertEqual(included, [])
        drafts, included, _ = gr.assemble(self.root, preview=True)
        self.assertEqual(sorted(included), ["en/en-articles", "en/en-two"])
        p = self.build(drafts, fixture=True)
        con = sqlite3.connect(p / "grammar.sqlite")
        self.assertEqual(con.execute("SELECT COUNT(*) FROM prerequisite").fetchone()[0], 1)

    def test_a_redistributable_pack_cannot_hold_a_restricted_concept(self):
        d = self.approve_all(self.put(template()))
        with self.assertRaisesRegex(PackError, "redistributable"):
            self.build([d], redistributable=True)

    def test_chinese_and_english_in_one_pack(self):
        e, z = template(), template("zh")
        p = self.build([e, z], fixture=True)
        self.assertEqual(gr.validate_grammar_pack(p)["languages"], ["en", "zh"])


class Tampering(Base):
    def make(self):
        return self.build([template()], fixture=True)

    def test_any_change_is_detected(self):
        p = self.make()
        with open(p / "grammar.sqlite", "r+b") as f:
            f.seek(-8, 2)
            f.write(b"\xff" * 8)
        with self.assertRaises(PackError):
            gr.validate_grammar_pack(p)

    def refix(self, p):
        m = json.loads((p / "manifest.json").read_text())
        db = p / "grammar.sqlite"
        m["artifacts"][0].update(sha256=hashlib.sha256(db.read_bytes()).hexdigest(), bytes=db.stat().st_size)
        (p / "manifest.json").write_text(json.dumps(m))

    def test_unreviewed_concept_in_a_production_manifest_is_refused_even_if_hashes_are_fixed(self):
        p = self.make()
        m = json.loads((p / "manifest.json").read_text())
        m["fixture"] = False
        (p / "manifest.json").write_text(json.dumps(m))
        con = sqlite3.connect(p / "grammar.sqlite")
        con.execute("UPDATE gr_meta SET value='false' WHERE key='fixture'")
        con.commit(); con.close()
        self.refix(p)
        with self.assertRaisesRegex(PackError, "unreviewed grammar is refused"):
            gr.validate_grammar_pack(p)

    def test_broken_exercise_json_and_official_wording_are_detected(self):
        p = self.make()
        con = sqlite3.connect(p / "grammar.sqlite")
        con.execute("UPDATE exercise SET data_json='{}' WHERE ord=0")
        con.commit(); con.close()
        self.refix(p)
        with self.assertRaises(PackError):
            gr.validate_grammar_pack(p)
        p2 = self.build([template()], fixture=True, pack_id="grammar-test2")
        con = sqlite3.connect(p2 / "grammar.sqlite")
        con.execute("UPDATE concept SET summary_vi='Chuẩn CEFR B1'")
        con.commit(); con.close()
        self.refix(p2)
        with self.assertRaisesRegex(PackError, "official-level"):
            gr.validate_grammar_pack(p2)

    def test_wrong_kind_schema_and_stray_files_are_refused(self):
        p = self.make()
        (p / "extra.txt").write_text("x")
        with self.assertRaises(PackError):
            gr.validate_grammar_pack(p)
        (p / "extra.txt").unlink()
        m = json.loads((p / "manifest.json").read_text())
        m["packKind"] = "audio"
        (p / "manifest.json").write_text(json.dumps(m))
        with self.assertRaisesRegex(PackError, "not a grammar pack"):
            gr.validate_grammar_pack(p)

    def test_a_stable_id_that_does_not_match_its_key_is_refused(self):
        p = self.make()
        con = sqlite3.connect(p / "grammar.sqlite")
        con.execute("PRAGMA foreign_keys=OFF")
        con.execute("UPDATE concept SET id='x'")
        con.commit(); con.close()
        self.refix(p)
        with self.assertRaises(PackError):
            gr.validate_grammar_pack(p)


class Routes(Base):
    def test_grammar_review_routes_serve_and_record_only_named_decisions(self):
        import threading
        import urllib.error
        import urllib.request
        from etl import review as rv
        self.put(template())
        srv = rv.serve(self.root, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        get = lambda u: urllib.request.urlopen(base + u)
        lst = json.load(get("/api/gr/list?lang=en"))
        self.assertEqual((lst[0]["slug"], lst[0]["overall"]), ("en-articles", "pending"))
        self.assertIn(b"Grammar review", get("/grammar").read())
        dr = json.load(get("/api/gr/draft?lang=en&slug=en-articles"))
        self.assertEqual(dr["problems"], [])
        self.assertEqual(dr["draft"]["conceptKey"], "en.articles")
        post = lambda b, hdr=True: urllib.request.urlopen(urllib.request.Request(base + "/api/gr/review", json.dumps(b).encode(), {"Content-Type": "application/json", **({"X-Review": "1"} if hdr else {})}))
        with self.assertRaises(urllib.error.HTTPError) as e:
            post({"lang": "en", "slug": "en-articles", "facet": "explanation", "decision": "approved", "reviewer": ""})
        self.assertEqual(e.exception.code, 400)
        with self.assertRaises(urllib.error.HTTPError):
            post({"lang": "en", "slug": "en-articles", "facet": "explanation", "decision": "approved", "reviewer": "Linh"}, hdr=False)
        r = json.load(post({"lang": "en", "slug": "en-articles", "facet": "explanation", "decision": "approved", "reviewer": "Linh"}))
        self.assertEqual(r["overall"], "in-review")
        with self.assertRaises(urllib.error.HTTPError):
            get("/api/gr/draft?lang=en&slug=..%2Fx")


if __name__ == "__main__":
    unittest.main()
