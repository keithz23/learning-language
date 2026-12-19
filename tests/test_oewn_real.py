"""The OEWN-enriched real packs (20261219) against the pack they were built beside (20261218). Skipped when either is absent."""
import json
import unittest
from pathlib import Path

from etl.hashing import sha256_file
from etl.oewn import POS_TO_WN, definition_coverage
from etl.pack import validate_pack
from etl.sqlite_ro import connect_readonly

ROOT = Path(__file__).resolve().parent.parent
OLD = ROOT / "processed" / "phase0-real" / "20261218"
NEW = ROOT / "processed" / "phase0-real" / "20261219"
DEV = ROOT / "processed" / "phase0-real-device" / "20261219"
have = all((d / "manifest.json").is_file() for d in (OLD, NEW, DEV))


@unittest.skipUnless(have, "NOT RUN: real packs 20261218/20261219 missing")
class EnrichedRealPackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = connect_readonly(OLD / "content.sqlite")
        cls.new = connect_readonly(NEW / "content.sqlite")
        cls.dev = connect_readonly(DEV / "content.sqlite")
        for c in (cls.old, cls.new, cls.dev):
            cls.addClassCleanup(c.close)

    def one(self, con, sql, *a):
        return con.execute(sql, a).fetchone()[0]

    def test_manifests_and_hashes(self):
        for d in (OLD, NEW, DEV):
            m = json.loads((d / "manifest.json").read_text())
            self.assertEqual(sha256_file(d / "content.sqlite"), m["artifacts"][0]["sha256"], d.name)
        self.assertTrue(validate_pack(DEV))
        slugs = {r["slug"] for r in json.loads((DEV / "manifest.json").read_text())["sourceReleases"]}
        self.assertEqual(slugs, {"cefr-j", "cefr-j-octanove-c1c2", "cc-cedict", "oewn"})

    def test_only_senses_and_one_release_were_added(self):
        q = lambda t: (self.one(self.old, f"SELECT COUNT(*) FROM {t}"), self.one(self.new, f"SELECT COUNT(*) FROM {t}"))
        for t in ("lexeme", "form", "pronunciation", "level_assignment", "gloss"):
            self.assertEqual(*q(t), t)
        self.assertEqual(q("sense")[1] - q("sense")[0], 30155)
        self.assertEqual(q("source_release")[1] - q("source_release")[0], 1)
        # no English definition on Chinese entries, none in gloss, all of them 'en'
        self.assertEqual(self.one(self.new, "SELECT COUNT(*) FROM sense s JOIN lexeme l ON l.id=s.lexeme_id WHERE s.definition IS NOT NULL AND l.language_code!='en'"), 0)
        self.assertEqual(self.one(self.new, "SELECT COUNT(*) FROM sense WHERE definition IS NOT NULL AND definition_language!='en'"), 0)
        self.assertEqual(self.one(self.new, "SELECT COUNT(*) FROM sense s LEFT JOIN gloss g ON g.sense_id=s.id WHERE s.definition IS NOT NULL AND g.id IS NOT NULL"), 0)

    def test_existing_ids_and_levels_unchanged(self):
        a = self.old.execute("SELECT id, identity_key, lemma, part_of_speech FROM lexeme ORDER BY id").fetchall()
        b = self.new.execute("SELECT id, identity_key, lemma, part_of_speech FROM lexeme ORDER BY id").fetchall()
        self.assertEqual(a, b)
        qa = "SELECT lexeme_id, scale, level_label FROM level_assignment ORDER BY 1,2,3"
        self.assertEqual(self.old.execute(qa).fetchall(), self.new.execute(qa).fetchall())

    def test_every_definition_has_oewn_provenance(self):
        n = self.one(self.dev, """SELECT COUNT(*) FROM sense s JOIN source_record sr ON sr.id=s.source_record_id JOIN source_release r ON r.id=sr.release_id
                                  WHERE s.definition_language='en' AND (r.source_slug!='oewn' OR sr.original_text!=s.definition)""")
        self.assertEqual(n, 0)

    def test_definitions_only_where_wordnet_has_a_pos(self):
        wn = tuple(POS_TO_WN)
        bad = self.one(self.dev, f"""SELECT COUNT(*) FROM sense s JOIN lexeme l ON l.id=s.lexeme_id
                                     WHERE s.definition_language='en' AND l.part_of_speech NOT IN ({','.join('?' * len(wn))})""", *wn)
        self.assertEqual(bad, 0)

    def test_published_coverage(self):
        c = definition_coverage(self.dev)
        self.assertEqual(c["total"]["lexemes"], 9853)
        self.assertEqual(c["total"]["with_definition"], 9279)
        self.assertEqual({k: v["with_definition"] for k, v in c["levels"].items()}, {"A1": 979, "A2": 1327, "B1": 2368, "B2": 2681, "C1": 1011, "C2": 913})


if __name__ == "__main__":
    unittest.main()
