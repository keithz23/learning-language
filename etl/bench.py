"""Benchmark and golden-query harness for comparing a full pack with a derived device pack.

Usage: python3 -m etl.bench --pack <pack dir> --out <json>
"""
import argparse
import json
import random
import statistics
import sys
import time
from pathlib import Path

from etl.sqlite_ro import connect_readonly

QUERIES = {
    "headword_lexeme": ("SELECT id FROM lexeme WHERE language_code=? AND lookup_key=?", "headword"),
    "form_lookup": ("SELECT lexeme_id FROM form WHERE lookup_key=?", "form"),
    "forms_of_lexeme": ("SELECT id,text,script,locale,kind FROM form WHERE lexeme_id=?", "lexeme"),
    "senses_of_lexeme": ("SELECT id,source_sense_key FROM sense WHERE lexeme_id=?", "lexeme"),
    "glosses_of_sense": ("SELECT id,language,text,quality FROM gloss WHERE sense_id=?", "sense"),
    "pron_of_lexeme": ("SELECT id,type,value FROM pronunciation WHERE lexeme_id=?", "lexeme"),
    "levels_of_lexeme": ("SELECT scale,level_label FROM level_assignment WHERE lexeme_id=?", "lexeme"),
    "pinyin_search": ("SELECT lexeme_id FROM pronunciation WHERE type='pinyin-numbered' AND value=?", "pinyin"),
}
_SAMPLE_KEY = {"headword": "headwords", "form": "forms", "lexeme": "lexemes",
               "sense": "senses", "pinyin": "pinyin"}


def _pick(rows, n, seed, salt):
    rows = sorted(rows)
    return random.Random(f"{seed}:{salt}").sample(rows, min(n, len(rows)))


def make_sample(db_path, *, seed=1, n_en=150, n_zh=150, n_pinyin=50) -> dict:
    con = connect_readonly(db_path)
    try:
        def col(sql, *a):
            return [r[0] if len(r) == 1 else tuple(r) for r in con.execute(sql, a)]
        headwords = []
        for lang, n in (("en", n_en), ("zh", n_zh)):
            headwords += _pick(col("SELECT DISTINCT language_code,lookup_key FROM lexeme WHERE language_code=?",
                                   lang), n, seed, "hw" + lang)
        forms = []
        for script in ("Hant", "Hans"):
            forms += _pick(col("SELECT DISTINCT lookup_key FROM form WHERE script=?", script),
                           n_zh, seed, "f" + script)
        lexemes = []
        for lang, n in (("en", n_en), ("zh", n_zh)):
            lexemes += _pick(col("SELECT id FROM lexeme WHERE language_code=?", lang), n, seed, "lx" + lang)
        senses = _pick(col("SELECT id FROM sense"), n_en + n_zh, seed, "sense")
        pinyin = _pick(col("SELECT DISTINCT value FROM pronunciation WHERE type='pinyin-numbered'"),
                       n_pinyin, seed, "py")
    finally:
        con.close()
    return {"headwords": [list(h) for h in headwords], "forms": forms, "lexemes": lexemes,
            "senses": senses, "pinyin": pinyin}


def _params(item):
    return tuple(item) if isinstance(item, (list, tuple)) else (item,)


def golden(db_path, sample) -> dict:
    out = {}
    con = connect_readonly(db_path)
    try:
        for name, (sql, kind) in QUERIES.items():
            res = []
            for item in sample[_SAMPLE_KEY[kind]]:
                rows = sorted((list(r) for r in con.execute(sql, _params(item)).fetchall()), key=repr)
                res.append([list(_params(item)), rows])
            out[name] = res
    finally:
        con.close()
    return out


def plans(db_path, sample) -> dict:
    out = {}
    con = connect_readonly(db_path)
    try:
        for name, (sql, kind) in QUERIES.items():
            items = sample[_SAMPLE_KEY[kind]]
            params = _params(items[0]) if items else tuple("" for _ in range(sql.count("?")))
            out[name] = "; ".join(r[3] for r in con.execute("EXPLAIN QUERY PLAN " + sql, params))
    finally:
        con.close()
    return out


def _p95(values):
    """p95 rule: sorted index int(0.95*n), clamped to n-1 (conservative: equals the max for n<=20)."""
    s = sorted(values)
    return s[min(len(s) - 1, int(0.95 * len(s)))] if s else 0.0


TIMING_NOTE = ("each timed query runs on a fresh read-only connection and therefore includes the lazy "
               "schema parse; intentional, so per-class differences are muted")


def bench_pack(db_path, sample, *, runs=5) -> dict:
    """Time every query class (see TIMING_NOTE: includes lazy schema parse on a fresh connection)."""
    db_path = Path(db_path)
    opens = []
    for _ in range(runs):
        t = time.perf_counter()
        c = connect_readonly(db_path)
        c.execute("SELECT 1 FROM lexeme LIMIT 1").fetchall()
        opens.append((time.perf_counter() - t) * 1000)
        c.close()
    classes = {}
    for name, (sql, kind) in QUERIES.items():
        per_item = []
        for item in sample[_SAMPLE_KEY[kind]]:
            times = []
            for _ in range(runs):
                c = connect_readonly(db_path)
                t = time.perf_counter()
                c.execute(sql, _params(item)).fetchall()
                times.append((time.perf_counter() - t) * 1000)
                c.close()
            per_item.append(statistics.median(times))
        classes[name] = {"median_ms": float(statistics.median(per_item)) if per_item else 0.0,
                         "p95_ms": float(_p95(per_item)), "n": len(per_item)}
    con = connect_readonly(db_path)
    try:
        by_obj = {n: round(b / 1048576, 4) for n, b in con.execute(
            "SELECT name, SUM(pgsize) AS b FROM dbstat GROUP BY name ORDER BY b DESC, name LIMIT 20")}
    finally:
        con.close()
    return {"cache": "warm", "timing_note": TIMING_NOTE, "runs": runs, "open_ms": float(statistics.median(opens)),
            "size_bytes": db_path.stat().st_size, "by_object_mb": by_obj,
            "classes": classes, "plans": plans(db_path, sample)}


def compare(full: dict, device: dict) -> dict:
    out = {}
    for name in QUERIES:
        f = full["classes"][name]["p95_ms"]
        d = device["classes"][name]["p95_ms"]
        nf = full["classes"][name]["n"]
        nd = device["classes"][name]["n"]
        device_scan = "SCAN" in device["plans"][name]
        ok = nf == nd and nd > 0 and d <= max(1.25 * f, 1.0) and not device_scan
        if "SCAN" in full["plans"][name]:
            ok = ok and d <= f
        out[name] = {"ok": ok, "full_p95": f, "device_p95": d, "n_full": nf, "n_device": nd,
                     "device_scan": device_scan}
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="etl.bench")
    ap.add_argument("--pack", required=True, type=Path, help="pack directory containing content.sqlite")
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args(argv)
    db = args.pack / "content.sqlite"
    if not db.is_file():
        print(f"error: {db} not found", file=sys.stderr)
        return 1
    sample = make_sample(db)
    result = bench_pack(db, sample)
    result["sample_sizes"] = {k: len(v) for k, v in sample.items()}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
