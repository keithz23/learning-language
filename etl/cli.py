"""Phase 0 build CLI: python3 -m etl.cli build --pack fixture|real."""
import argparse
import datetime
import json
import shutil
import sys
import tempfile
from pathlib import Path

from etl.cedict import parse_cedict
from etl.cefrj import SCALE_CEFRJ, SCALE_OCTANOVE, parse_cefrj
from etl.device import derive_device_pack
from etl.hashing import sha256_file
from etl.load import ReleaseMeta, load_cedict, load_en_levels, load_synthetic_vi
from etl.pack import PackError, build_pack
from etl.report import write_staging
from etl.schema import create_content_db
from etl import topics as topics_mod
from etl import learning as learning_mod
from etl import curriculum as curriculum_mod

CEFRJ_H = ["headword", "pos", "CEFR", "CoreInventory 1", "CoreInventory 2", "Threshold"]
OCT_H = ["headword", "pos", "CEFR", "notes"]
SUMS_SELF = "raw/SHA256SUMS.txt"  # its own line can never match; skipped (see DECISIONS.md)
FIXTURE_RETRIEVED_AT = "2026-12-18T00:00:00Z"
FIXTURE_LICENSE = "synthetic test fixture (no real source)"
FIXTURE_ATTR = "synthetic fixture data, not study content"
REPO_URL = "https://github.com/openlanguageprofiles/olp-en-cefrj"


class BuildError(Exception):
    """Expected build failure (exit 1)."""


class UsageError(Exception):
    """Bad arguments (exit 2)."""


def verify_raw(raw: Path) -> None:
    sums = raw / "SHA256SUMS.txt"
    if not sums.is_file():
        raise BuildError(f"missing {sums}")
    for n, line in enumerate(sums.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        digest, sep, rel = line.partition("  ")
        if not sep or not rel:
            raise BuildError(f"{sums}:{n}: malformed line")
        if rel == SUMS_SELF:
            continue
        if not rel.startswith("raw/"):
            raise BuildError(f"{sums}:{n}: unexpected path {rel!r}")
        sub = rel[len("raw/"):]
        parts = sub.split("/")
        if (sub.startswith("/") or "\\" in sub or "\x00" in sub
                or any(c in ("", ".", "..") for c in parts)):
            raise BuildError(f"{sums}:{n}: unsafe path in SHA256SUMS: {rel!r}")
        path = raw / sub
        if not path.resolve().is_relative_to(raw.resolve()):
            raise BuildError(f"{sums}:{n}: unsafe path in SHA256SUMS (resolves outside raw): {rel!r}")
        if not path.is_file():
            raise BuildError(f"raw file listed in SHA256SUMS is missing: {rel}")
        if sha256_file(path) != digest:
            raise BuildError(f"raw hash mismatch: {rel}")


def _sums_lookup(raw: Path) -> dict:
    out = {}
    for line in (raw / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines():
        digest, _, rel = line.partition("  ")
        if rel:
            out[rel] = digest
    return out


def _sources_fixture(fixtures: Path):
    files = {"fixture-cefrj": fixtures / "fixture-cefrj_sample.csv",
             "fixture-octanove": fixtures / "fixture-octanove_sample.csv",
             "fixture-cedict": fixtures / "fixture-cedict_sample.txt",
             "fixture-synthetic-vi": fixtures / "synthetic_vi.json"}
    for p in files.values():
        if not p.is_file():
            raise BuildError(f"missing fixture file: {p}")

    def meta(slug):
        return ReleaseMeta(slug=slug, version="1", url=None, license=FIXTURE_LICENSE,
                           attribution=FIXTURE_ATTR, input_sha256=sha256_file(files[slug]),
                           retrieved_at=FIXTURE_RETRIEVED_AT)
    return {
        "pack_id": "phase0-fixture", "fixture": True, "locales": ["en", "zh", "vi"],
        "meta": {s: meta(s) for s in files},
        "parse": {
            "fixture-cefrj": lambda: parse_cefrj(files["fixture-cefrj"], scale=SCALE_CEFRJ, expect_header=CEFRJ_H),
            "fixture-octanove": lambda: parse_cefrj(files["fixture-octanove"], scale=SCALE_OCTANOVE, expect_header=OCT_H),
            "fixture-cedict": lambda: parse_cedict(files["fixture-cedict"]),
        },
        "vi_path": files["fixture-synthetic-vi"],
    }


def _sources_real(raw: Path):
    sums = _sums_lookup(raw)
    retrieved = (raw / "RETRIEVED_AT.txt").read_text(encoding="utf-8").strip()
    spec = {
        "cefr-j": ("1.5", REPO_URL,
                   "CEFR-J Wordlist: free for research and commercial use with citation; copyright "
                   "Tono Laboratory, TUFS (see raw/cefr-j/1.5/README.md)",
                   "The CEFR-J Wordlist Version 1.5. Compiled by Yukio Tono, Tokyo University of Foreign "
                   "Studies. Retrieved from http://www.cefr-j.org/download.html on 1/20/2020.",
                   "cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv"),
        "cefr-j-octanove-c1c2": ("1.0", REPO_URL, "CC BY-SA 4.0",
                   "Octanove Vocabulary Profile C1/C2 version 1.0, created by Octanove Labs; distributed "
                   "via Open Language Profiles (github.com/openlanguageprofiles/olp-en-cefrj).",
                   "cefr-j-octanove-c1c2/1.0/octanove-vocabulary-profile-c1c2-1.0.csv"),
        "cc-cedict": ("2026-12-17", "https://www.mdbg.net/chinese/dictionary?page=cc-cedict",
                   "CC BY-SA 4.0",
                   "CC-CEDICT, community maintained free Chinese-English dictionary, published by MDBG. "
                   "CEDICT: copyright 1997, 1998 Paul Andrew Denisowski.",
                   "cc-cedict/2026-12-17/cedict_1_0_ts_utf-8_mdbg.txt"),
    }
    files, meta = {}, {}
    for slug, (ver, url, lic, attr, rel) in spec.items():
        files[slug] = raw / rel
        digest = sums.get("raw/" + rel)
        if digest is None:
            raise BuildError(f"no SHA-256 entry for raw/{rel} in SHA256SUMS.txt")
        meta[slug] = ReleaseMeta(slug=slug, version=ver, url=url, license=lic, attribution=attr,
                                 input_sha256=digest, retrieved_at=retrieved)
    return {
        "pack_id": "phase0-real", "fixture": False, "locales": ["en", "zh"],
        "meta": meta,
        "parse": {
            "cefr-j": lambda: parse_cefrj(files["cefr-j"], scale=SCALE_CEFRJ, expect_header=CEFRJ_H),
            "cefr-j-octanove-c1c2": lambda: parse_cefrj(files["cefr-j-octanove-c1c2"], scale=SCALE_OCTANOVE, expect_header=OCT_H),
            "cc-cedict": lambda: parse_cedict(files["cc-cedict"]),
        },
        "vi_path": None,
    }


def _is_under(path: Path, root: Path) -> bool:
    return Path(path).resolve().is_relative_to(Path(root).resolve())


def reconcile(slug: str, counts: dict) -> None:
    if counts["input"] != counts["imported"] + counts["rejected"] + counts["duplicate_collapsed"]:
        raise BuildError(f"reconciliation failed for {slug}: {counts}")


def run_build(args) -> int:
    raw, store, staging = Path(args.raw), Path(args.store), Path(args.staging)
    for label, p in (("--store", store), ("--staging", staging)):
        if _is_under(p, raw):
            raise UsageError(f"refusing to write {label} {p} under raw dir {raw}")
    real = args.pack == "real"
    if real:
        if not raw.is_dir():
            raise BuildError(f"raw dir not found: {raw}")
        verify_raw(raw)
    cfg = _sources_real(raw) if real else _sources_fixture(Path(args.fixtures))
    version = args.pack_version or datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d")
    target = store / cfg["pack_id"] / version
    if target.exists() or target.is_symlink():
        raise PackError(f"target pack already exists: {target}")

    tmp = Path(tempfile.mkdtemp(prefix="etl-build-"))
    try:
        if _is_under(tmp, raw):
            raise UsageError(f"refusing temp dir {tmp} under raw dir {raw}")
        db = tmp / "content.sqlite"
        results = {}
        con = create_content_db(db, pack_id=cfg["pack_id"], pack_version=version, fixture=cfg["fixture"])
        try:
            for slug, parse in cfg["parse"].items():
                res = parse()
                reconcile(slug, res.counts)
                results[slug] = res
                (load_cedict if slug.endswith("cedict") else load_en_levels)(con, cfg["meta"][slug], res)
            if cfg["vi_path"] is not None:
                slug = "fixture-synthetic-vi"
                load_synthetic_vi(con, cfg["meta"][slug], cfg["vi_path"])
        finally:
            con.close()
        pack = build_pack(store, db, pack_id=cfg["pack_id"], pack_version=version,
                          fixture=cfg["fixture"], locales=cfg["locales"],
                          releases=list(cfg["meta"].values()))
        if real:
            try:
                verify_raw(raw)
            except BuildError:
                shutil.rmtree(pack, ignore_errors=True)
                try:
                    pack.parent.rmdir()
                except OSError:
                    pass
                raise
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    for slug, res in results.items():
        write_staging(staging, slug, cfg["meta"][slug].version, res)
        c = res.counts
        print(f"{slug}: input={c['input']} imported={c['imported']} "
              f"rejected={c['rejected']} duplicate_collapsed={c['duplicate_collapsed']}")
    print(f"pack: {pack}")
    return 0


def run_derive_device(args) -> int:
    raw, store, source = Path(args.raw), Path(args.store), Path(args.source)
    if _is_under(store, raw):
        raise UsageError(f"refusing to write --store {store} under raw dir {raw}")
    pack = derive_device_pack(source, store)
    full_size = (source / "content.sqlite").stat().st_size
    dev_size = (pack / "content.sqlite").stat().st_size
    print(f"device pack: {pack}")
    print(f"size: full={full_size} device={dev_size} saved={(full_size - dev_size) / full_size * 100:.1f}%")
    return 0


def run_topics(args) -> int:
    """Slice A: classify CEFR-J thematic tags into reviewable topic candidates (no pack written)."""
    raw, staging, out = Path(args.raw), Path(args.staging), Path(args.out)
    for label, p in (("--staging", staging), ("--out", out)):
        if _is_under(p, raw):
            raise UsageError(f"refusing to write {label} {p} under raw dir {raw}")
    verify_raw(raw)
    csv_path = raw / "cefr-j/1.5/cefrj-vocabulary-profile-1.5.csv"
    res = parse_cefrj(csv_path, scale=SCALE_CEFRJ, expect_header=CEFRJ_H)
    reconcile("cefr-j", res.counts)
    tmap = topics_mod.load_topic_map(Path(args.topic_map))
    themes = topics_mod.load_themes(Path(args.themes))
    entries, occ = topics_mod.extract(res, CEFRJ_H, tmap)
    report = topics_mod.summarize(res, occ, entries)
    if not report["reconciles"]:
        raise BuildError("topic occurrence counts do not reconcile")
    report["themes"] = topics_mod.write_candidates(out, entries, themes, topics_mod.lemma_pos_map(res))
    if args.pack:
        db = Path(args.pack) / "content.sqlite"
        if not db.is_file():
            raise BuildError(f"no content.sqlite in {args.pack}")
        report["id_resolution"] = topics_mod.resolve_in_pack(entries, db)
    topics_mod.write_report(staging / "cefr-j" / "1.5" / "topics.report.json", report)
    verify_raw(raw)
    print(f"tagged rows: {report['rows_with_any_tag']} of {report['imported_rows']}; "
          f"occurrences: {report['occurrences_by_class']}")
    for theme, c in report["themes"].items():
        print(f"theme {theme}: {c['candidates']} candidates {c['by_cefr']}")
    if "id_resolution" in report:
        r = report["id_resolution"]
        print(f"id resolution: {r['resolved']}/{r['checked']} resolved, {len(r['unresolved'])} unresolved")
    return 0


def run_build_learning(args) -> int:
    """Slice B: build a learning pack from a JSON spec (fixture or reviewed content)."""
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    dictionary = Path(args.dictionary) if args.dictionary else None
    pack = learning_mod.build_learning_pack(Path(args.store), spec, dictionary_pack_dir=dictionary,
                                            require_real=args.require_real)
    print(f"learning pack: {pack}")
    return 0


def run_validate_learning(args) -> int:
    dictionary = Path(args.dictionary) if args.dictionary else None
    report = learning_mod.validate_learning_pack(Path(args.pack), dictionary, require_real=args.require_real)
    print(json.dumps(report, sort_keys=True, ensure_ascii=False))
    return 0


def run_curriculum(args) -> int:
    """Slice C: generate (preserving human decisions), validate and summarize starter lists."""
    out, themes = Path(args.out), topics_mod.load_themes(Path(args.themes))
    pack_db = Path(args.pack) / "content.sqlite" if args.pack else None
    if args.generate:
        rep = curriculum_mod.generate(Path(args.candidates), out)
        for theme, r in sorted(rep.items()):
            print(f"{theme}: {r['rows']} rows {r['by_cefr']} preserved={r['preserved_decisions']} stale={len(r['stale'])}")
    problems = []
    for theme in sorted(themes):
        f = out / f"{theme}.csv"
        if f.exists():
            problems += curriculum_mod.validate_file(f, pack_db)
        else:
            problems.append(f"{theme}.csv is missing")
    for theme, r in curriculum_mod.summarize(out, themes).items():
        print(f"{theme}: rows={r['rows']} reviewed={r['reviewed']} keep={r['keep']}" + (" THIN" if r["thin"] else ""))
    for p in problems:
        print(f"problem: {p}", file=sys.stderr)
    return 1 if problems else 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="etl.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="build a content pack")
    b.add_argument("--pack", choices=["fixture", "real"], required=True)
    b.add_argument("--store", default="processed")
    b.add_argument("--staging", default="staging")
    b.add_argument("--raw", default="raw")
    b.add_argument("--pack-version")
    b.add_argument("--fixtures", default="tests/fixtures")
    d = sub.add_parser("derive-device", help="derive a device-profile pack from a full pack")
    d.add_argument("--source", required=True, help="full pack directory")
    d.add_argument("--store", default="processed")
    d.add_argument("--raw", default="raw")
    t = sub.add_parser("topics", help="recover CEFR-J thematic tags as topic candidates (slice A)")
    t.add_argument("--raw", default="raw")
    t.add_argument("--staging", default="staging")
    t.add_argument("--out", default="curriculum/en/_candidates")
    t.add_argument("--topic-map", default="taxonomy/topic_map.csv")
    t.add_argument("--themes", default="taxonomy/starter_themes.csv")
    t.add_argument("--pack", help="dictionary pack directory to check id resolution against")
    bl = sub.add_parser("build-learning", help="build a learning pack from a JSON spec (slice B)")
    bl.add_argument("--spec", required=True)
    bl.add_argument("--store", default="processed")
    bl.add_argument("--dictionary", help="dictionary pack directory (refs are checked against it)")
    bl.add_argument("--require-real", action="store_true", help="refuse a fixture pack")
    vl = sub.add_parser("validate-learning", help="validate a learning pack directory (slice B)")
    vl.add_argument("pack")
    vl.add_argument("--dictionary")
    vl.add_argument("--require-real", action="store_true")
    cu = sub.add_parser("curriculum", help="generate/validate/summarize English starter lists (slice C)")
    cu.add_argument("--candidates", default="curriculum/en/_candidates")
    cu.add_argument("--out", default="curriculum/en")
    cu.add_argument("--themes", default="taxonomy/starter_themes.csv")
    cu.add_argument("--pack", help="dictionary pack directory: keys must resolve in it")
    cu.add_argument("--generate", action="store_true", help="create or refresh the lists from candidates")
    try:
        args = parser.parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0)
    try:
        if args.cmd == "topics":
            return run_topics(args)
        if args.cmd == "curriculum":
            return run_curriculum(args)
        if args.cmd == "build-learning":
            return run_build_learning(args)
        if args.cmd == "validate-learning":
            return run_validate_learning(args)
        return run_derive_device(args) if args.cmd == "derive-device" else run_build(args)
    except UsageError as e:
        print(f"usage error: {e}", file=sys.stderr)
        return 2
    except (BuildError, PackError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
