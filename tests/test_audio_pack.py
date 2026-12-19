"""Audio packs (Phase 9 slice F): schema, builder, validator, draft review and the production/preview rules."""
import datetime
import hashlib
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import audio as au
from etl.pack import PackError

TODAY = datetime.date(2026, 12, 20)
REF = {"packId": "reading-original", "minPackVersion": "1"}
WAV = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 40
M4A = b"\x00\x00\x00\x18ftypM4A " + b"\x00" * 40


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.spec_dir = self.tmp / "spec"
        self.spec_dir.mkdir()
        (self.spec_dir / "a.wav").write_bytes(WAV)
        (self.spec_dir / "b.m4a").write_bytes(M4A)
        self.store = self.tmp / "store"
        self.store.mkdir()

    def clip(self, **kw):
        c = {"passageRef": au.passage_ref("en-morning"), "sentenceOrd": 0, "locale": "en-US", "format": "wav", "durationMs": 1500, "file": "a.wav",
             "origin": "recorded", "speaker": "Reader A", "source": "project recording", "license": "CC0-1.0", "attribution": "Project",
             "redistributable": True, "review": {"status": "approved", "by": "Linh", "on": "2026-12-20"}}
        c.update(kw)
        return c

    def spec(self, clips, **kw):
        s = {"packId": "audio-test", "packVersion": "1", "fixture": False, "redistributable": False, "readingPack": REF, "clips": clips}
        s.update(kw)
        return s

    def build(self, spec):
        return au.build_audio_pack(self.store, spec, self.spec_dir)


class Production(Base):
    def test_approved_recorded_clip_builds_and_validates(self):
        p = self.build(self.spec([self.clip(), self.clip(sentenceOrd=None, format="m4a", file="b.m4a")]))
        rep = au.validate_audio_pack(p)
        self.assertEqual(rep["clips"], 2)
        self.assertEqual(rep["locales"], ["en-US"])
        m = json.loads((p / "manifest.json").read_text())
        self.assertEqual((m["packKind"], m["formatVersion"], m["fixture"]), ("audio", 1, False))

    def test_generated_audio_is_refused_in_production(self):
        with self.assertRaisesRegex(PackError, "machine-generated"):
            self.build(self.spec([self.clip(origin="tts-generated")]))

    def test_unreviewed_audio_is_refused_in_production(self):
        with self.assertRaisesRegex(PackError, "unreviewed"):
            self.build(self.spec([self.clip(review={"status": "preview"})]))
        with self.assertRaisesRegex(PackError, "reviewer name"):
            self.build(self.spec([self.clip(review={"status": "approved", "by": "", "on": ""})]))
        self.assertEqual(list(self.store.iterdir()), [], "a refused build leaves nothing behind")

    def test_zh_cn_is_never_a_substitute_for_zh_tw(self):
        with self.assertRaisesRegex(PackError, "zh-CN"):
            self.build(self.spec([self.clip(locale="zh-CN")]))
        p = self.build(self.spec([self.clip(locale="zh-TW")]))
        self.assertEqual(au.validate_audio_pack(p)["locales"], ["zh-TW"])

    def test_a_redistributable_pack_cannot_hold_a_restricted_clip(self):
        with self.assertRaisesRegex(PackError, "not redistributable"):
            self.build(self.spec([self.clip(redistributable=False)], redistributable=True))

    def test_mislabelled_or_missing_files_are_refused(self):
        with self.assertRaisesRegex(PackError, "not m4a"):
            self.build(self.spec([self.clip(format="m4a")]))
        with self.assertRaisesRegex(PackError, "missing or outside"):
            self.build(self.spec([self.clip(file="../x.wav")]))

    def test_duplicate_targets_and_empty_packs_are_refused(self):
        with self.assertRaisesRegex(PackError, "UNIQUE"):
            self.build(self.spec([self.clip(), self.clip()]))
        with self.assertRaisesRegex(PackError, "at least one clip"):
            self.build(self.spec([]))

    def test_fixture_pack_is_refused_when_real_is_required(self):
        p = self.build(self.spec([self.clip(origin="tts-generated", review={"status": "preview"})], fixture=True))
        au.validate_audio_pack(p)
        with self.assertRaisesRegex(PackError, "fixture pack refused"):
            au.validate_audio_pack(p, require_real=True)


class Tampering(Base):
    def make(self):
        return self.build(self.spec([self.clip()]))

    def test_any_change_to_the_database_is_detected(self):
        p = self.make()
        with open(p / "audio.sqlite", "r+b") as f:
            f.seek(-8, 2)
            f.write(b"\xff" * 8)
        with self.assertRaises(PackError):
            au.validate_audio_pack(p)

    def test_blob_that_no_longer_matches_its_hash_is_detected_even_if_the_manifest_is_fixed(self):
        p = self.make()
        con = sqlite3.connect(p / "audio.sqlite")
        con.execute("UPDATE audio_clip SET data = ?, bytes = ?", (WAV + b"X", len(WAV) + 1))
        con.commit(); con.close()
        m = json.loads((p / "manifest.json").read_text())
        m["artifacts"][0].update(sha256=hashlib.sha256((p / "audio.sqlite").read_bytes()).hexdigest(), bytes=(p / "audio.sqlite").stat().st_size)
        (p / "manifest.json").write_text(json.dumps(m))
        with self.assertRaisesRegex(PackError, "sha256 does not match"):
            au.validate_audio_pack(p)

    def test_unexpected_files_and_wrong_kind_are_refused(self):
        p = self.make()
        (p / "extra.txt").write_text("x")
        with self.assertRaisesRegex(PackError, "exactly manifest.json and audio.sqlite"):
            au.validate_audio_pack(p)
        (p / "extra.txt").unlink()
        m = json.loads((p / "manifest.json").read_text()); m["packKind"] = "reading"
        (p / "manifest.json").write_text(json.dumps(m))
        with self.assertRaisesRegex(PackError, "not an audio pack"):
            au.validate_audio_pack(p)


class References(Base):
    def reading(self, with_sentence=True):
        d = self.tmp / "reading"
        d.mkdir()
        c = sqlite3.connect(d / "reading.sqlite")
        c.execute("CREATE TABLE passage(id TEXT)"); c.execute("CREATE TABLE sentence(passage_id TEXT, ord INTEGER)")
        c.execute("INSERT INTO passage VALUES(?)", (au.passage_ref("en-morning"),))
        if with_sentence:
            c.execute("INSERT INTO sentence VALUES(?,0)", (au.passage_ref("en-morning"),))
        c.commit(); c.close()
        return d

    def test_clips_must_point_at_real_passages_and_sentences(self):
        au.build_audio_pack(self.store, self.spec([self.clip()]), self.spec_dir, reading_pack_dir=self.reading())

    def test_a_clip_for_a_missing_sentence_is_refused(self):
        with self.assertRaisesRegex(PackError, "not in the reading pack"):
            au.build_audio_pack(self.store, self.spec([self.clip(sentenceOrd=7)]), self.spec_dir, reading_pack_dir=self.reading())


class Drafts(Base):
    def draft(self, **kw):
        sha = hashlib.sha256(WAV).hexdigest()
        d = {"slug": "en-morning", "language": "en", "locale": "en-US", "origin": "recorded", "license": "CC0-1.0", "attribution": "Project",
             "source": "project recording", "speaker": "Reader A", "reviews": au.new_reviews(),
             "clips": [{"sentenceOrd": 0, "file": "en-morning/0.wav", "format": "wav", "durationMs": 1500, "sha256": sha}]}
        d.update(kw)
        return d

    def put(self, d):
        root = self.tmp / "cur"
        f = root / "audio" / "en" / "en-morning" / "0.wav"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(WAV)
        au.save(root, d)
        return root

    def test_a_new_draft_is_pending_and_cannot_enter_a_production_pack(self):
        root = self.put(self.draft())
        self.assertEqual(au.overall(au.load(root, "en", "en-morning")), "pending")
        spec, inc, skipped = au.assemble(root, pack_id="a", pack_version="1", reading_ref=REF)
        self.assertEqual((inc, skipped, spec["clips"]), ([], ["en/en-morning"], []))

    def test_only_a_named_person_can_approve_and_all_facets_are_needed(self):
        root = self.put(self.draft())
        with self.assertRaisesRegex(au.AudioError, "name"):
            au.apply_facet(root, "en", "en-morning", "audio", "approved", "")
        au.apply_facet(root, "en", "en-morning", "audio", "approved", "Linh", today=TODAY)
        self.assertEqual(au.overall(au.load(root, "en", "en-morning")), "in-review")
        au.apply_facet(root, "en", "en-morning", "license", "approved", "Linh", today=TODAY)
        spec, inc, _ = au.assemble(root, pack_id="a", pack_version="1", reading_ref=REF)
        self.assertEqual(inc, ["en/en-morning"])
        p = au.build_audio_pack(self.store, spec, root / "audio")
        self.assertEqual(au.validate_audio_pack(p)["clips"], 1)

    def test_generated_audio_stays_out_of_production_even_when_approved_but_is_allowed_in_preview(self):
        root = self.put(self.draft(origin="tts-generated"))
        for f in au.FACETS:
            au.apply_facet(root, "en", "en-morning", f, "approved", "Linh", today=TODAY)
        _, inc, skipped = au.assemble(root, pack_id="a", pack_version="1", reading_ref=REF)
        self.assertEqual((inc, skipped), ([], ["en/en-morning"]))
        spec, inc, _ = au.assemble(root, pack_id="a", pack_version="1", reading_ref=REF, preview=True)
        self.assertTrue(spec["fixture"] and inc)

    def test_a_file_changed_after_registration_is_refused(self):
        root = self.put(self.draft())
        (root / "audio" / "en" / "en-morning" / "0.wav").write_bytes(WAV + b"!")
        with self.assertRaisesRegex(au.AudioError, "changed since"):
            au.assemble(root, pack_id="a", pack_version="1", reading_ref=REF, preview=True)

    def test_draft_validation(self):
        self.assertTrue(au.validate_draft(self.draft(locale="zh-CN")))
        self.assertTrue(au.validate_draft(self.draft(clips=[])))
        self.assertTrue(au.validate_draft(self.draft(clips=[{"sentenceOrd": 0, "file": "../x.wav", "format": "wav", "durationMs": 1, "sha256": "0" * 64}])))
        self.assertEqual(au.validate_draft(self.draft()), [])


class Shipped(unittest.TestCase):
    def test_no_audio_drafts_are_approved_yet(self):
        root = Path(__file__).resolve().parent.parent / "curriculum"
        for lang in ("en", "zh"):
            for s in au.list_slugs(root, lang):
                self.assertNotEqual(au.overall(au.load(root, lang, s)), "approved", f"{lang}/{s}")


if __name__ == "__main__":
    unittest.main()


class ReviewServer(Base):
    def test_audio_routes_serve_confined_files_and_record_only_named_decisions(self):
        import threading
        import urllib.error
        import urllib.request
        from etl import review as rv
        d = Drafts("test_draft_validation").draft()
        root = self.tmp / "cur"
        f = root / "audio" / "en" / "en-morning" / "0.wav"
        f.parent.mkdir(parents=True)
        f.write_bytes(WAV)
        au.save(root, d)
        srv = rv.serve(root, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        base = f"http://127.0.0.1:{srv.server_address[1]}"
        get = lambda u: urllib.request.urlopen(base + u)
        self.assertEqual(json.load(get("/api/au/list?lang=en"))[0]["overall"], "pending")
        self.assertEqual(get("/api/au/file?lang=en&slug=en-morning&i=0").read(), WAV)
        self.assertIn(b"Audio review", get("/audio").read())
        with self.assertRaises(urllib.error.HTTPError) as e:
            get("/api/au/file?lang=en&slug=en-morning&i=5")
        self.assertEqual(e.exception.code, 400)
        post = lambda b, hdr=True: urllib.request.urlopen(urllib.request.Request(base + "/api/au/review", json.dumps(b).encode(), {"Content-Type": "application/json", **({"X-Review": "1"} if hdr else {})}))
        with self.assertRaises(urllib.error.HTTPError) as e:
            post({"lang": "en", "slug": "en-morning", "facet": "audio", "decision": "approved", "reviewer": ""})
        self.assertEqual(e.exception.code, 400)
        with self.assertRaises(urllib.error.HTTPError):
            post({"lang": "en", "slug": "en-morning", "facet": "audio", "decision": "approved", "reviewer": "Linh"}, hdr=False)
        self.assertEqual(json.load(post({"lang": "en", "slug": "en-morning", "facet": "audio", "decision": "approved", "reviewer": "Linh"}))["overall"], "in-review")
