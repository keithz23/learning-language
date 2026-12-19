"""OEWN adapter/loader on a hand-written SYNTHETIC WN-LMF fixture (no real WordNet data is used or downloaded)."""
import gzip
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from etl import oewn
from etl.load import ReleaseMeta, load_en_levels
from etl.cefrj import SCALE_CEFRJ, parse_cefrj
from etl.identity import en_identity_key, stable_id
from etl.schema import create_content_db
from etl.records import AdapterResult, Parsed

FIX = Path(__file__).resolve().parent / "fixtures" / "fixture-oewn_sample.xml"
REL = ReleaseMeta("oewn", "fixture-1", None, "CC BY 4.0", "attr", "0" * 64, "2026-12-19T00:00:00Z")
CEFR_REL = ReleaseMeta("fixture-cefrj", "1", None, "synthetic", "synthetic", "1" * 64, "2026-12-19T00:00:00Z")


def make_db(tmp: Path, rows):
    """rows: (lemma, pos, level) -> English lexemes through the real loader path."""
    csv = tmp / "c.csv"
    csv.write_text("headword,pos,CEFR,CoreInventory 1,CoreInventory 2,Threshold\n" +
                   "".join(f"{l},{p},{c},,,\n" for l, p, c in rows), encoding="utf-8")
    con = create_content_db(tmp / "content.sqlite", pack_id="t", pack_version="1", fixture=True)
    load_en_levels(con, CEFR_REL, parse_cefrj(csv, scale=SCALE_CEFRJ, expect_header=["headword", "pos", "CEFR", "CoreInventory 1", "CoreInventory 2", "Threshold"]))
    return con


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)


class ParseTests(Base):
    def test_meta_is_read_from_the_file(self):
        m = oewn.read_lexicon_meta(FIX)
        self.assertEqual((m["id"], m["version"], m["license"]), ("oewn", "fixture-1", oewn.CC_BY_4))

    def test_counts_reconcile_and_bad_senses_are_quarantined_with_reasons(self):
        r = oewn.parse_oewn(FIX)
        c = r.counts
        self.assertEqual(c["input"], c["imported"] + c["rejected"] + c["out_of_scope"])
        self.assertEqual(sorted(q.reason for q in r.quarantine), ["no-definition", "unknown-synset"])
        self.assertTrue(all(rec.fields["definition"] for rec in r.records))

    def test_wanted_filters_by_casefolded_lemma_and_counts_the_rest(self):
        r = oewn.parse_oewn(FIX, wanted={"apple"})
        self.assertEqual({x.fields["lemma"] for x in r.records}, {"apple"})
        self.assertEqual(r.counts["imported"], 2)
        self.assertEqual(r.counts["input"], r.counts["imported"] + r.counts["rejected"] + r.counts["out_of_scope"])

    def test_gz_and_plain_parse_identically(self):
        gz = self.tmp / "o.xml.gz"
        gz.write_bytes(gzip.compress(FIX.read_bytes()))
        a, b = oewn.parse_oewn(FIX), oewn.parse_oewn(gz)
        self.assertEqual([x.source_key for x in a.records], [x.source_key for x in b.records])

    def test_refuses_entities_non_lmf_and_two_lexicons(self):
        ent = self.tmp / "e.xml"
        ent.write_text('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><LexicalResource><Lexicon id="o"/></LexicalResource>')
        with self.assertRaisesRegex(oewn.OewnError, "entity"):
            oewn.parse_oewn(ent)
        non = self.tmp / "n.xml"
        non.write_text("<root/>")
        with self.assertRaises(oewn.OewnError):
            oewn.read_lexicon_meta(non)
        two = self.tmp / "t.xml"
        two.write_text('<LexicalResource><Lexicon id="a"/><Lexicon id="b"/></LexicalResource>')
        with self.assertRaisesRegex(oewn.OewnError, "exactly one"):
            oewn.parse_oewn(two)


class MatchLoadTests(Base):
    def db(self):
        return make_db(self.tmp, [("apple", "noun", "A1"), ("March", "noun", "A1"), ("march", "noun", "B1"), ("light", "adjective", "A2"),
                                  ("light", "noun", "B1"), ("the", "determiner", "A1"), ("bad", "adjective", "A1"), ("quux", "noun", "B2")])

    def test_pos_and_case_matching_rules(self):
        con = self.db()
        ids = lambda lem, pos: sorted(k for _, k in oewn.match_lexemes(con, lem, pos))
        self.assertEqual(ids("apple", "n"), [en_identity_key("apple", "noun")])
        self.assertEqual(ids("March", "n"), [en_identity_key("March", "noun")], "exact case wins")
        self.assertEqual(ids("march", "n"), [en_identity_key("march", "noun")])
        self.assertEqual(ids("MARCH", "n"), sorted([en_identity_key("March", "noun"), en_identity_key("march", "noun")]), "no exact match: casefold")
        self.assertEqual(ids("light", "a"), [en_identity_key("light", "adjective")])
        self.assertEqual(ids("light", "s"), [en_identity_key("light", "adjective")], "satellite adjective belongs to adjective")
        self.assertEqual(ids("light", "v"), [])
        self.assertEqual(ids("the", "n"), [], "a noun sense never attaches to a determiner")
        self.assertEqual(ids("light", "x"), [])

    def test_load_attaches_ordered_english_definitions_and_never_creates_lexemes_or_glosses(self):
        con = self.db()
        n_lex = con.execute("SELECT COUNT(*) FROM lexeme").fetchone()[0]
        res = oewn.parse_oewn(FIX, wanted={r[0] for r in con.execute("SELECT lookup_key FROM lexeme")})
        st = oewn.load_oewn_definitions(con, REL, res)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM lexeme").fetchone()[0], n_lex)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM gloss").fetchone()[0], 0, "definitions are not translations")
        apple = stable_id(en_identity_key("apple", "noun"))
        rows = con.execute("SELECT definition, definition_language FROM sense WHERE lexeme_id=? ORDER BY source_sense_key", (apple,)).fetchall()
        self.assertEqual([r[1] for r in rows], ["en", "en"])
        self.assertTrue(rows[0][0].startswith("fruit with red") and rows[1][0].startswith("native Eurasian tree"), "WordNet sense order kept")
        self.assertEqual(st["lexemes_enriched"], 5)  # apple, March, march, light adj (2 senses), light noun
        light_adj = stable_id(en_identity_key("light", "adjective"))
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sense WHERE lexeme_id=?", (light_adj,)).fetchone()[0], 2)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sense WHERE lexeme_id=?", (stable_id(en_identity_key("the", "determiner")),)).fetchone()[0], 0)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sense WHERE lexeme_id=?", (stable_id(en_identity_key("bad", "adjective")),)).fetchone()[0], 0)

    def test_provenance_every_sense_has_a_source_record_of_the_oewn_release(self):
        con = self.db()
        oewn.load_oewn_definitions(con, REL, oewn.parse_oewn(FIX))
        bad = con.execute("""SELECT COUNT(*) FROM sense s JOIN source_record sr ON sr.id=s.source_record_id JOIN source_release r ON r.id=sr.release_id
                             WHERE s.definition_language='en' AND r.source_slug!='oewn'""").fetchone()[0]
        self.assertEqual(bad, 0)
        loc = con.execute("SELECT locator, original_text FROM source_record WHERE source_key='oewn-apple__1.13.00::'").fetchone()
        self.assertIn("oewn-apple-n", loc[0])
        self.assertTrue(loc[1].startswith("fruit"))

    def test_reload_is_refused_not_duplicated(self):
        con = self.db()
        res = oewn.parse_oewn(FIX)
        oewn.load_oewn_definitions(con, REL, res)
        with self.assertRaises(sqlite3.IntegrityError):
            oewn.load_oewn_definitions(con, REL, res)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sense WHERE definition_language='en'").fetchone()[0], 7)

    def test_ids_do_not_depend_on_load_order_or_wanted_filter(self):
        a = self.db()
        oewn.load_oewn_definitions(a, REL, oewn.parse_oewn(FIX))
        d2 = self.tmp / "b"
        d2.mkdir()
        b = make_db(d2, [("apple", "noun", "A1"), ("March", "noun", "A1"), ("march", "noun", "B1"), ("light", "adjective", "A2"),
                         ("light", "noun", "B1"), ("the", "determiner", "A1"), ("bad", "adjective", "A1"), ("quux", "noun", "B2")])
        oewn.load_oewn_definitions(b, REL, oewn.parse_oewn(FIX, wanted={r[0] for r in b.execute("SELECT lookup_key FROM lexeme")}))
        q = "SELECT id, lexeme_id, source_sense_key, definition FROM sense ORDER BY id"
        self.assertEqual(a.execute(q).fetchall(), b.execute(q).fetchall())

    def test_dry_run_reports_the_same_coverage_as_a_real_load_and_writes_nothing(self):
        con = self.db()
        res = oewn.parse_oewn(FIX)
        before = con.execute("SELECT COUNT(*) FROM sense").fetchone()[0]
        d = oewn.dry_run(con, res)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sense").fetchone()[0], before)
        st = oewn.load_oewn_definitions(con, REL, res)
        self.assertEqual(d["coverage"], oewn.definition_coverage(con))
        self.assertEqual((d["senses_would_insert"], d["lexemes_enriched"]), (st["senses_inserted"], st["lexemes_enriched"]))

    def test_coverage_by_level_is_truthful(self):
        con = self.db()
        oewn.load_oewn_definitions(con, REL, oewn.parse_oewn(FIX))
        cov = oewn.definition_coverage(con)
        lv = cov["levels"]
        self.assertEqual(lv["A1"], {"lexemes": 4, "with_definition": 2, "without_wordnet_pos": 1, "wordnet_pos_but_no_match": 1, "percent": 50.0})  # apple, March | the | bad
        self.assertEqual(lv["B2"]["wordnet_pos_but_no_match"], 1)  # quux
        t = cov["total"]
        self.assertEqual(t["lexemes"], t["with_definition"] + t["without_wordnet_pos"] + t["wordnet_pos_but_no_match"])
        self.assertEqual(t["lexemes"], 8)


if __name__ == "__main__":
    unittest.main()


from etl.cli import BuildError, oewn_source
from etl.device import derive_device_pack
from etl.hashing import sha256_file
from etl.pack import build_pack, validate_pack


class IntegrationTests(Base):
    n = 0

    def raw(self, text=None, register=True):
        IntegrationTests.n += 1
        raw = self.tmp / f"raw{IntegrationTests.n}"
        (raw / "oewn" / "fixture-1").mkdir(parents=True)
        f = raw / "oewn" / "fixture-1" / "oewn.xml"
        f.write_text(text if text is not None else FIX.read_text(encoding="utf-8"), encoding="utf-8")
        stamp = f.parent / "RETRIEVED_AT.txt"
        stamp.write_text("2026-12-19T00:00:00Z\n")
        (raw / "SHA256SUMS.txt").write_text((f"{sha256_file(f)}  raw/oewn/fixture-1/oewn.xml\n{sha256_file(stamp)}  raw/oewn/fixture-1/RETRIEVED_AT.txt\n") if register else "")
        return raw

    def test_source_meta_comes_from_the_file_and_license_is_enforced(self):
        raw = self.raw()
        meta, path = oewn_source(raw, "oewn/fixture-1/oewn.xml")
        self.assertEqual((meta.slug, meta.version, meta.license), ("oewn", "fixture-1", "CC BY 4.0"))
        self.assertIn("Princeton University", meta.attribution)
        self.assertEqual(meta.retrieved_at, "2026-12-19T00:00:00Z")
        self.assertEqual(meta.input_sha256, sha256_file(path))
        with self.assertRaisesRegex(BuildError, "SHA-256"):
            oewn_source(self.raw(register=False), "oewn/fixture-1/oewn.xml")
        with self.assertRaisesRegex(BuildError, "license"):
            oewn_source(self.raw(FIX.read_text(encoding="utf-8").replace(oewn.CC_BY_4, "https://example.invalid/proprietary")), "oewn/fixture-1/oewn.xml")
        slash = self.raw(FIX.read_text(encoding="utf-8").replace(oewn.CC_BY_4, oewn.CC_BY_4.rstrip("/")))
        self.assertEqual(oewn_source(slash, "oewn/fixture-1/oewn.xml")[0].license, "CC BY 4.0", "the real 2026 file writes the URL without a trailing slash")
        with self.assertRaisesRegex(BuildError, "under"):
            oewn_source(raw, "../../etc/passwd")

    def test_enriched_pack_validates_and_survives_device_derivation(self):
        con = make_db(self.tmp, [("apple", "noun", "A1"), ("light", "adjective", "A2")])
        oewn.load_oewn_definitions(con, REL, oewn.parse_oewn(FIX))
        con.commit()
        con.close()
        pack = build_pack(self.tmp / "store", self.tmp / "content.sqlite", pack_id="t", pack_version="1", fixture=True, locales=["en"], releases=[CEFR_REL, REL])
        self.assertTrue(validate_pack(pack))
        dev = derive_device_pack(pack, self.tmp / "store")
        c = sqlite3.connect(f"file:{dev / 'content.sqlite'}?mode=ro", uri=True)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM sense WHERE definition_language='en'").fetchone()[0], 4)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM source_release WHERE source_slug='oewn'").fetchone()[0], 1)
        self.assertEqual(oewn.definition_coverage(c)["total"]["percent"], 100.0)
