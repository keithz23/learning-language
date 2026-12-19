"""Approved curriculum rows -> learning pack. Synthetic fixtures only (tests/fixtures/fixture-cefrj_topics.csv)."""
import csv
import json
import sqlite3
import unittest
from pathlib import Path

from etl import curriculum as cu, learning, topics
from etl.cefrj import SCALE_CEFRJ, parse_cefrj
from etl.cli import CEFRJ_H, main
from etl.identity import stable_id
from etl.pack import PackError
from tests.test_learning_pack import FIX, MAP, SRC, Base

ROOT = Path(__file__).resolve().parent.parent
THEMES = ROOT / "taxonomy" / "starter_themes.csv"


class StarterPackTests(Base):
    def setUp(self):
        super().setUp()
        res = parse_cefrj(FIX, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
        tmap = topics.load_topic_map(MAP)
        entries, _ = topics.extract(res, CEFRJ_H, tmap)
        self.cands, self.cur = self.tmp / "cand", self.tmp / "cur"
        topics.write_candidates(self.cands, entries, topics.load_themes(THEMES), topics.lemma_pos_map(res))
        cu.generate(self.cands, self.cur)
        self.source = {k: v for k, v in SRC.items()}

    def review(self, theme, plan):
        comments, rows = cu._read(self.cur / f"{theme}.csv")
        for i, (decision) in plan.items():
            rows[i].update(decision=decision, reviewer="tester" if decision != "pending" else "", reviewed_on="2026-12-19" if decision != "pending" else "")
        cu._write(self.cur / f"{theme}.csv", rows)
        return rows

    def spec(self):
        return cu.to_spec(self.cur, self.cands, THEMES, self.source, pack_id="starter-en", pack_version="1")

    def test_nothing_approved_is_a_refusal_not_an_empty_pack(self):
        with self.assertRaisesRegex(cu.CurriculumError, "no approved"):
            self.spec()

    def test_only_keep_rows_enter_the_pack(self):
        fam = self.review("family", {0: "keep", 1: "drop", 2: "unsure"})
        food = self.review("food-drinks", {1: "keep"})
        spec = self.spec()
        refs = {i["lexemeRef"] for l in spec["lessons"] for i in l["items"]}
        self.assertEqual(refs, {stable_id(fam[0]["lexeme_key"]), stable_id(food[1]["lexeme_key"])})
        for bad in (1, 2):
            self.assertNotIn(stable_id(fam[bad]["lexeme_key"]), refs)
        self.assertEqual({m["lexemeRef"] for m in spec["members"]}, refs)
        pack = learning.build_learning_pack(self.store, spec, dictionary_pack_dir=self.dict_dir)
        rep = learning.validate_learning_pack(pack, self.dict_dir)
        self.assertEqual(rep["counts"]["lesson_item"], 2)
        con = sqlite3.connect(f"file:{pack / 'learning.sqlite'}?mode=ro", uri=True)
        self.assertEqual({r[0] for r in con.execute("SELECT evidence FROM lesson_item")}, {"reviewed"})
        self.assertEqual({r[0] for r in con.execute("SELECT curation_label FROM lesson")}, {cu.LABEL})
        self.assertEqual({r[0] for r in con.execute("SELECT level_scale FROM lesson")}, {cu.SCALE})
        self.assertEqual(con.execute("SELECT COUNT(*) FROM lesson_item WHERE source_record_id IS NULL").fetchone()[0], 0)
        con.close()

    def test_lessons_are_chunked_per_level(self):
        keys = [f"en|w{i:02d}|noun" for i in range(25)]
        rows = [{"lexeme_key": k, "headword": k.split("|")[1], "pos": "noun", "cefr": "A1" if i < 12 else "A2", "source_fields": "CoreInventory 1",
                 "source_labels": "Shopping", "proposed_theme": "shopping", "flags": "", "decision": "keep", "reviewer": "tester",
                 "reviewed_on": "2026-12-19", "note": ""} for i, k in enumerate(keys)]
        cu._write(self.cur / "shopping.csv", rows)
        with open(self.cands / "shopping.csv", "w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=topics.CANDIDATE_COLUMNS, lineterminator="\n")
            w.writeheader()
            for r in rows:
                w.writerow({"lexeme_id": stable_id(r["lexeme_key"]), "lexeme_key": r["lexeme_key"], "headword": r["headword"], "pos": "noun", "cefr": r["cefr"],
                            "source_fields": "CoreInventory 1", "source_labels": "Shopping", "topic_slugs": "shopping", "rule_ids": "exact-label",
                            "source_key": r["headword"] + "|noun", "source_locator": "row 1", "flags": ""})
        spec = self.spec()
        sizes = [(l["levelLabel"], len(l["items"])) for l in spec["lessons"]]
        self.assertEqual(sizes, [("A1", 10), ("A1", 2), ("A2", 10), ("A2", 3)])
        self.assertEqual(len({l["slug"] for l in spec["lessons"]}), 4)

    def test_invalid_curriculum_file_blocks_the_build(self):
        theme = "family"
        comments, rows = cu._read(self.cur / f"{theme}.csv")
        rows[0].update(decision="keep", reviewer="", reviewed_on="")  # approved by nobody
        cu._write(self.cur / f"{theme}.csv", rows)
        with self.assertRaisesRegex(cu.CurriculumError, "invalid"):
            self.spec()

    def test_unresolved_word_cannot_reach_a_shippable_pack(self):
        theme = "family"
        comments, rows = cu._read(self.cur / f"{theme}.csv")
        rows[0].update(decision="keep", reviewer="tester", reviewed_on="2026-12-19", lexeme_key="en|nonexistent|noun", headword="nonexistent")
        cu._write(self.cur / f"{theme}.csv", rows)
        with self.assertRaises((cu.CurriculumError, PackError)):
            learning.build_learning_pack(self.store, self.spec(), dictionary_pack_dir=self.dict_dir)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_cli_exit_3_when_blocked(self):
        # no raw/ needed: the blocker is detected before any source is read only if sources load; use real raw if present
        if not (ROOT / "raw" / "SHA256SUMS.txt").is_file():
            self.skipTest("NOT RUN: raw/ missing")
        rc = main(["curriculum", "--build-pack", "--out", str(self.cur), "--candidates", str(self.cands), "--store", str(self.store), "--raw", str(ROOT / "raw")])
        self.assertEqual(rc, 3)
        self.assertEqual(list(self.store.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
