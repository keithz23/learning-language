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
from etl.bundle import build_bundle
from etl.hashing import sha256_file
from etl.load import ReleaseMeta, load_cedict, load_en_levels, load_synthetic_vi
from etl.pack import PackError, build_pack
from etl.report import write_staging
from etl.schema import create_content_db
from etl import topics as topics_mod
from etl import learning as learning_mod
from etl import reading as reading_mod
from etl import curriculum as curriculum_mod
from etl import content as content_mod
from etl import audio as audio_mod
from etl import grammar as grammar_mod
from etl import units as units_mod
from etl import review as review_mod
from etl import oewn as oewn_mod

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


def oewn_source(raw: Path, rel: str) -> tuple:
    """(ReleaseMeta, path) for a registered OEWN file under raw/. License and version come from the file's own <Lexicon>."""
    path = (Path(raw) / rel)
    if not _is_under(path, raw) or not path.is_file():
        raise BuildError(f"--oewn must name an existing file under {raw}: {rel}")
    digest = _sums_lookup(Path(raw)).get("raw/" + rel.replace("\\", "/"))
    if digest is None:
        raise BuildError(f"no SHA-256 entry for raw/{rel} in SHA256SUMS.txt (register the file first)")
    try:
        m = oewn_mod.read_lexicon_meta(path)
    except oewn_mod.OewnError as e:
        raise BuildError(str(e)) from e
    if (m.get("license") or "").rstrip("/") != oewn_mod.CC_BY_4.rstrip("/"):
        raise BuildError(f"OEWN license is {m.get('license')!r}, expected {oewn_mod.CC_BY_4}: refusing to build")
    if not m.get("version"):
        raise BuildError("OEWN file has no version")
    stamp = path.parent / "RETRIEVED_AT.txt"  # each dataset carries its own retrieval time (raw/RETRIEVED_AT.txt is the first batch's)
    if not stamp.is_file() or _sums_lookup(Path(raw)).get("raw/" + stamp.relative_to(raw).as_posix()) is None:
        raise BuildError(f"{stamp} must exist next to the OEWN file and be listed in SHA256SUMS.txt")
    retrieved = stamp.read_text(encoding="utf-8").strip()
    attribution = (f"Open English WordNet {m['version']} ({m.get('url', '')}), copyright (c) 2019-present The Open English WordNet Team, "
                   "licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Based on the Princeton University WordNet database; "
                   "the original Princeton WordNet license terms apply to the underlying data (WNDB_License.txt in the Open English WordNet distribution).")
    return ReleaseMeta("oewn", m["version"], m.get("url"), "CC BY 4.0", attribution, digest, retrieved), path


def _is_under(path: Path, root: Path) -> bool:
    return Path(path).resolve().is_relative_to(Path(root).resolve())


def reconcile(slug: str, counts: dict) -> None:
    if counts["input"] != counts["imported"] + counts["rejected"] + counts["duplicate_collapsed"] + counts.get("out_of_scope", 0):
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
    if args.oewn and not real:
        raise UsageError("--oewn is only for --pack real")
    cfg = _sources_real(raw) if real else _sources_fixture(Path(args.fixtures))
    oewn_path = None
    if args.oewn:
        cfg["meta"]["oewn"], oewn_path = oewn_source(raw, args.oewn)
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
            if oewn_path is not None:
                wanted = {r[0] for r in con.execute("SELECT lookup_key FROM lexeme WHERE language_code='en'")}
                res = oewn_mod.parse_oewn(oewn_path, wanted)
                reconcile("oewn", res.counts)
                results["oewn"] = res
                oewn_stats = oewn_mod.load_oewn_definitions(con, cfg["meta"]["oewn"], res)
                oewn_cov = oewn_mod.definition_coverage(con)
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
    if oewn_path is not None:
        print(f"oewn: {oewn_stats}")
        (Path(staging) / "oewn" / cfg["meta"]["oewn"].version).mkdir(parents=True, exist_ok=True)
        (Path(staging) / "oewn" / cfg["meta"]["oewn"].version / "coverage.json").write_text(
            json.dumps({"stats": oewn_stats, "coverage": oewn_cov}, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"pack: {pack}")
    return 0


def run_oewn_report(args) -> int:
    """Read-only dry run: how well would this OEWN file cover the dictionary's English lexemes, by level?"""
    raw = Path(args.raw)
    meta, path = oewn_source(raw, args.oewn)
    from etl.sqlite_ro import connect_readonly
    con = connect_readonly(Path(args.pack) / "content.sqlite")
    try:
        wanted = {r[0] for r in con.execute("SELECT lookup_key FROM lexeme WHERE language_code='en'")}
        res = oewn_mod.parse_oewn(path, wanted)
        reconcile("oewn", res.counts)
        rep = oewn_mod.dry_run(con, res)
    finally:
        con.close()
    rep["release"] = {"version": meta.version, "sha256": meta.input_sha256}
    rep["parse_counts"] = res.counts
    out = Path(args.staging) / "oewn" / meta.version
    out.mkdir(parents=True, exist_ok=True)
    (out / "dry-run.json").write_text(json.dumps(rep, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    for lvl, c in rep["coverage"]["levels"].items():
        print(f"{lvl}: {c['with_definition']}/{c['lexemes']} ({c['percent']}%)")
    t = rep["coverage"]["total"]
    print(f"total: {t['with_definition']}/{t['lexemes']} ({t['percent']}%); no WordNet POS: {t['without_wordnet_pos']}; unmatched: {t['wordnet_pos_but_no_match']}")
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


def run_build_reading(args) -> int:
    """Phase 8 slice A: build a reading pack from a JSON spec. Unapproved passages are refused."""
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    dictionary = Path(args.dictionary) if args.dictionary else None
    pack = reading_mod.build_reading_pack(Path(args.store), spec, dictionary_pack_dir=dictionary, require_real=args.require_real)
    print(f"reading pack: {pack}")
    return 0


def run_validate_reading(args) -> int:
    dictionary = Path(args.dictionary) if args.dictionary else None
    report = reading_mod.validate_reading_pack(Path(args.pack), dictionary, require_real=args.require_real)
    print(json.dumps(report, sort_keys=True, ensure_ascii=False))
    return 0


def run_audio(args) -> int:
    """Phase 9: audio review drafts (curriculum/audio) and audio packs. register / validate / coverage / build / check-pack."""
    root = Path(args.root)
    if args.action == "coverage":
        print(json.dumps(audio_mod.coverage(root), indent=1, sort_keys=True))
        return 0
    if args.action == "check-pack":
        rep = audio_mod.validate_audio_pack(Path(args.pack), Path(args.reading_pack) if args.reading_pack else None, require_real=args.require_real)
        print(json.dumps(rep, sort_keys=True))
        return 0
    if args.action == "register":
        import hashlib
        import wave
        if not (args.lang and args.slug and args.locale and args.origin and args.clips_dir and args.license and args.attribution and args.source):
            raise UsageError("register needs --lang --slug --locale --origin --clips-dir --license --attribution --source")
        src = Path(args.clips_dir)
        dest = Path(root) / "audio" / args.lang / args.slug
        dest.mkdir(parents=True, exist_ok=True)
        clips = []
        for f in sorted(src.glob("*.wav")):
            stem = f.stem
            so = None if stem == "whole" else int(stem)
            with wave.open(str(f), "rb") as w:
                dur = int(1000 * w.getnframes() / w.getframerate())
            shutil.copyfile(f, dest / f.name)
            clips.append({"sentenceOrd": so, "file": f"{args.slug}/{f.name}", "format": "wav", "durationMs": max(1, dur),
                          "sha256": hashlib.sha256(f.read_bytes()).hexdigest()})
        d = {"slug": args.slug, "language": args.lang, "locale": args.locale, "origin": args.origin, "license": args.license, "attribution": args.attribution,
             "source": args.source, "speaker": args.speaker, "voice": args.voice, "engine": args.engine, "reviews": audio_mod.new_reviews(), "clips": clips}
        audio_mod.save(root, d)
        print(f"registered {len(clips)} clips for {args.lang}/{args.slug} (all review facets pending)")
        return 0
    bad = 0
    drafts = [audio_mod.load(root, lg, sl) for lg in audio_mod.LOCALES for sl in audio_mod.list_slugs(root, lg)]
    for d in drafts:
        for p in audio_mod.validate_draft(d) + audio_mod.verify_files(root, d):
            print(f"{d.get('language')}/{d.get('slug')}: {p}")
            bad += 1
    if args.action == "validate":
        print(f"{len(drafts)} audio drafts, {bad} problems")
        return 1 if bad else 0
    if bad:
        raise PackError("fix the problems above first")
    if not args.reading_pack:
        raise UsageError("--reading-pack is required (the reading pack the clips belong to)")
    rm = json.loads((Path(args.reading_pack) / "manifest.json").read_text(encoding="utf-8"))
    ref = {"packId": rm["packId"], "minPackVersion": rm["packVersion"]}
    import sqlite3 as _sq
    con = _sq.connect(f"file:{Path(args.reading_pack) / 'reading.sqlite'}?mode=ro", uri=True)
    try:
        passages = {r[0] for r in con.execute("SELECT id FROM passage")}
    finally:
        con.close()
    spec, included, skipped = audio_mod.assemble(root, pack_id=args.pack_id, pack_version=args.pack_version, reading_ref=ref, preview=args.preview, passages=passages)
    for x in skipped:
        print(f"skipped (not approved recorded audio): {x}")
    if not spec["clips"]:
        raise PackError("no audio to build: nothing is approved" + ("" if args.preview else " (use --preview for a labelled test pack)"))
    out = audio_mod.build_audio_pack(Path(args.store), spec, Path(root) / "audio", reading_pack_dir=Path(args.reading_pack))
    print(f"built {out} ({len(included)} passages, {len(spec['clips'])} clips{', PREVIEW fixture' if args.preview else ''})")
    return 0


def run_grammar(args) -> int:
    """Phase 10: grammar drafts (curriculum/grammar) and grammar packs. validate / resolve / coverage / build / check-pack."""
    root = Path(args.root)
    if args.action == "coverage":
        print(json.dumps(grammar_mod.coverage(root), ensure_ascii=False, indent=1, sort_keys=True))
        return 0
    dictionary = Path(args.dictionary) if args.dictionary else None
    reading = Path(args.reading_pack) if args.reading_pack else None
    if args.action == "check-pack":
        if not args.pack:
            raise UsageError("--pack is required")
        print(json.dumps(grammar_mod.validate_grammar_pack(Path(args.pack), dictionary_dir=dictionary, reading_pack_dir=reading, require_real=args.require_real), sort_keys=True, ensure_ascii=False))
        return 0
    drafts = grammar_mod.load_all(root)
    bad = 0
    for d in drafts:
        for p in grammar_mod.validate_draft(d):
            print(f"{d.get('language')}/{d.get('slug')}: {p}")
            bad += 1
    for p in grammar_mod.validate_set(drafts):
        print(f"set: {p}")
        bad += 1
    if args.action == "validate":
        if dictionary:
            for d in drafts:
                for p in grammar_mod.check_refs(d, dictionary):
                    print(f"{d['language']}/{d['slug']}: {p}")
                    bad += 1
        print(f"{len(drafts)} grammar drafts, {bad} problems")
        return 1 if bad else 0
    if bad:
        raise PackError("fix the problems above first")
    if not dictionary:
        raise UsageError("--dictionary is required")
    if args.action == "resolve":
        unresolved = 0
        for d in drafts:
            res = grammar_mod.resolve(d, dictionary)
            grammar_mod.save(root, d)
            for r in res:
                if r["status"] != "resolved":
                    unresolved += 1
                    print(f"{d['language']}/{d['slug']}: {r['headword']}: {r['status']} " + "; ".join(f"{c['lemma']} ({c['pos']}): {c['gloss'][:40]}" for c in r["candidates"][:4]))
        print(f"resolved references written; {unresolved} unresolved")
        return 1 if unresolved else 0
    included_drafts, included, skipped = grammar_mod.assemble(root, preview=args.preview)
    for x in skipped:
        print(f"skipped (not approved on every facet): {x}")
    if not included_drafts:
        print("nothing to build: no grammar draft is approved on every facet" + ("" if args.preview else " (use --preview for a labelled test pack)"), file=sys.stderr)
        return 3
    ref = pack_mod_ref(dictionary)
    rref = None
    if reading:
        rm = json.loads((reading / "manifest.json").read_text(encoding="utf-8"))
        rref = {"packId": rm["packId"], "minPackVersion": rm["packVersion"]}
    out = grammar_mod.build_grammar_pack(Path(args.store), included_drafts, pack_id=args.pack_id, pack_version=args.pack_version, fixture=bool(args.preview),
                                         dictionary_ref=ref, reading_ref=rref, reading_pack_dir=reading, dictionary_dir=dictionary)
    print(f"built {out} ({len(included)} concepts{', PREVIEW: unreviewed drafts, fixture, never bundle' if args.preview else ''})")
    return 0


def run_units(args) -> int:
    """Phase 11: curriculum units (curriculum/paths) and curriculum packs. validate / resolve / coverage / build / check-pack."""
    root = Path(args.root)
    if args.action == "coverage":
        print(json.dumps(units_mod.coverage(root), ensure_ascii=False, indent=1, sort_keys=True))
        return 0
    dictionary = Path(args.dictionary) if args.dictionary else None
    reading = Path(args.reading_pack) if args.reading_pack else None
    grammar_pack = Path(args.grammar_pack) if args.grammar_pack else None
    if args.action == "check-pack":
        if not args.pack:
            raise UsageError("--pack is required")
        print(json.dumps(units_mod.validate_pack(Path(args.pack), dictionary_dir=dictionary, reading_pack_dir=reading, grammar_pack_dir=grammar_pack, require_real=args.require_real), sort_keys=True, ensure_ascii=False))
        return 0
    ctx = units_mod.context(root, reading)
    drafts = units_mod.load_all(root)
    bad = 0
    for d in drafts:
        for p in units_mod.validate_draft(d, ctx):
            print(f"{d.get('language')}/{d.get('slug')}: {p}")
            bad += 1
    for p in units_mod.validate_set(drafts):
        print(f"set: {p}")
        bad += 1
    if args.action == "validate":
        if dictionary:
            for d in drafts:
                for p in units_mod.check_refs(d, dictionary):
                    print(f"{d['language']}/{d['slug']}: {p}")
                    bad += 1
        print(f"{len(drafts)} curriculum units, {bad} problems")
        return 1 if bad else 0
    if bad:
        raise PackError("fix the problems above first")
    if not dictionary:
        raise UsageError("--dictionary is required")
    if args.action == "resolve":
        unresolved = 0
        for d in drafts:
            res = units_mod.resolve(d, dictionary)
            units_mod.save(root, d, ctx)
            for r in res:
                if r["status"] != "resolved":
                    unresolved += 1
                    print(f"{d['language']}/{d['slug']}: {r['headword']}: {r['status']} " + "; ".join(f"{c['lemma']} ({c['pos']}): {c['gloss'][:40]}" for c in r["candidates"][:4]))
        print(f"resolved references written; {unresolved} unresolved")
        return 1 if unresolved else 0
    included_drafts, included, skipped = units_mod.assemble(root, preview=args.preview, ctx=ctx)
    for x in skipped:
        print(f"skipped: {x}")
    if not included_drafts:
        print("nothing to build: no unit is approved on every facet" + ("" if args.preview else " (use --preview for a labelled test pack)"), file=sys.stderr)
        return 3
    ref = pack_mod_ref(dictionary)
    rref = gref = None
    if reading:
        rm = json.loads((reading / "manifest.json").read_text(encoding="utf-8"))
        rref = {"packId": rm["packId"], "minPackVersion": rm["packVersion"]}
    if grammar_pack:
        gm = json.loads((grammar_pack / "manifest.json").read_text(encoding="utf-8"))
        gref = {"packId": gm["packId"], "minPackVersion": gm["packVersion"]}
    out = units_mod.build_pack(Path(args.store), included_drafts, pack_id=args.pack_id, pack_version=args.pack_version, fixture=bool(args.preview), dictionary_ref=ref,
                               reading_ref=rref, grammar_ref=gref, ctx=ctx, dictionary_dir=dictionary, reading_pack_dir=reading, grammar_pack_dir=grammar_pack)
    print(f"built {out} ({len(included)} units{', PREVIEW: unreviewed drafts, fixture, never bundle' if args.preview else ''})")
    return 0


def run_content(args) -> int:
    """Content track: validate / resolve / coverage / build reading packs from reviewable drafts (curriculum/reading)."""
    root = Path(args.root)
    if args.action == "coverage":
        print(json.dumps(content_mod.coverage(root), ensure_ascii=False, indent=1, sort_keys=True))
        return 0
    drafts = content_mod.load_all(root)
    dictionary = Path(args.dictionary) if args.dictionary else None
    bad = 0
    for d in drafts:
        for p in content_mod.validate(d):
            print(f"{d.get('language')}/{d.get('slug')}: {p}")
            bad += 1
    if args.action == "validate":
        if dictionary:
            for d in drafts:
                for p in content_mod.check_refs(d, dictionary):
                    print(f"{d['language']}/{d['slug']}: {p}")
                    bad += 1
        print(f"{len(drafts)} drafts, {bad} problems")
        return 1 if bad else 0
    if bad:
        raise PackError("fix the problems above first")
    if not dictionary:
        raise UsageError("--dictionary is required")
    if args.action == "resolve":
        unresolved = 0
        for d in drafts:
            res = content_mod.resolve(d, dictionary)
            content_mod.save(root, d)
            for r in res:
                if r["status"] != "resolved":
                    unresolved += 1
                    print(f"{d['language']}/{d['slug']}: {r['headword']}: {r['status']} " + "; ".join(f"{c['lemma']} ({c['pos']}): {c['gloss'][:40]}" for c in r["candidates"][:4]))
        print(f"resolved references written; {unresolved} unresolved")
        return 1 if unresolved else 0
    # build
    ref = pack_mod_ref(dictionary)
    spec, included, skipped = content_mod.assemble(drafts, pack_id=args.pack_id, pack_version=args.pack_version, dictionary_ref=ref, preview=args.preview)
    for k, v in sorted(skipped.items()):
        print(f"skipped {k}: {v}")
    if not included:
        print("nothing to build: no draft is approved on every facet", file=sys.stderr)
        return 3
    pack = reading_mod.build_reading_pack(Path(args.store), spec, dictionary_pack_dir=dictionary, require_real=not args.preview)
    print(f"reading pack: {pack}  ({len(included)} passages{', PREVIEW: unreviewed drafts, fixture, never bundle' if args.preview else ''})")
    return 0


def pack_mod_ref(dictionary: Path) -> dict:
    m = json.loads((dictionary / "manifest.json").read_text(encoding="utf-8"))
    base = (m.get("derivedFrom") or {}).get("packId", m["packId"])
    return {"packId": base, "minPackVersion": str(m["packVersion"]), "schemaVersion": m["schemaVersion"]}


def run_review_server(args) -> int:
    srv = review_mod.serve(Path(args.root), args.port, Path(args.dictionary) if getattr(args, 'dictionary', None) else None)
    print(f"review tool: http://127.0.0.1:{srv.server_address[1]}/  (Ctrl+C to stop; edits curriculum CSVs in {args.root})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def _build_starter_pack(args, out: Path) -> int:
    """Approved starter entries -> a learning pack. Refuses (exit 3) when nothing is approved."""
    meta = _sources_real(Path(args.raw))["meta"]["cefr-j"]
    source = {"slug": meta.slug, "version": meta.version, "url": meta.url, "license": meta.license, "attribution": meta.attribution,
              "sha256": meta.input_sha256, "retrievedAt": meta.retrieved_at, "redistributable": True}
    dictionary = None
    if args.pack:
        m = json.loads((Path(args.pack) / "manifest.json").read_text(encoding="utf-8"))
        dictionary = {"packId": (m.get("derivedFrom") or {}).get("packId", m["packId"]), "minPackVersion": str(m["packVersion"]), "schemaVersion": m["schemaVersion"]}
    try:
        spec = curriculum_mod.to_spec(out, Path(args.candidates), Path(args.themes), source, pack_id="starter-en",
                                      pack_version=args.pack_version or datetime.date.today().strftime("%Y%m%d"), dictionary=dictionary)
    except curriculum_mod.CurriculumError as e:
        print(f"BLOCKED: {e}", file=sys.stderr)
        return 3
    pack = learning_mod.build_learning_pack(Path(args.store), spec, dictionary_pack_dir=Path(args.pack) if args.pack else None, require_real=True)
    print(f"learning pack: {pack}")
    return 0


def run_curriculum(args) -> int:
    """Slice C: generate (preserving human decisions), validate and summarize starter lists."""
    out, themes = Path(args.out), topics_mod.load_themes(Path(args.themes))
    pack_db = Path(args.pack) / "content.sqlite" if args.pack else None
    if args.generate:
        rep = curriculum_mod.generate(Path(args.candidates), out)
        for theme, r in sorted(rep.items()):
            print(f"{theme}: {r['rows']} rows {r['by_cefr']} preserved={r['preserved_decisions']} stale={len(r['stale'])}")
    if args.checklist:
        dest = Path(args.checklist_out)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(curriculum_mod.checklist_markdown(out, themes), encoding="utf-8")
        print(f"checklist: {dest}")
    if args.build_pack:
        return _build_starter_pack(args, out)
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
    b.add_argument("--oewn", help="path under raw/ of a registered Open English WordNet WN-LMF file (adds English definitions)")
    o = sub.add_parser("oewn-report", help="read-only dry run of OEWN definition coverage by level")
    o.add_argument("--oewn", required=True)
    o.add_argument("--pack", required=True, help="pack directory (full or device) with English lexemes")
    o.add_argument("--raw", default="raw")
    o.add_argument("--staging", default="staging")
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
    bu = sub.add_parser("bundle", help="put several content packs into one .zip that the app imports in a single step")
    bu.add_argument("packs", nargs="+", help="pack directories (manifest.json + <kind>.sqlite)")
    bu.add_argument("--out", required=True)
    bu.add_argument("--preview", action="store_true", help="allow unreviewed or non-redistributable packs: private testing only")
    br = sub.add_parser("build-reading", help="build a reading pack from a JSON spec (Phase 8 slice A)")
    br.add_argument("--spec", required=True)
    br.add_argument("--store", default="processed")
    br.add_argument("--dictionary", help="dictionary pack directory (refs are checked against it)")
    br.add_argument("--require-real", action="store_true", help="refuse a fixture pack")
    vr = sub.add_parser("validate-reading", help="validate a reading pack directory (Phase 8 slice A)")
    vr.add_argument("pack")
    vr.add_argument("--dictionary")
    vr.add_argument("--require-real", action="store_true")
    ct = sub.add_parser("content", help="content track: reviewable draft reading passages (curriculum/reading)")
    ct.add_argument("action", choices=["validate", "resolve", "coverage", "build"])
    ct.add_argument("--root", default="curriculum")
    ct.add_argument("--dictionary", help="dictionary pack directory (lexeme references are resolved/checked against it)")
    ct.add_argument("--store", default="processed")
    ct.add_argument("--pack-id", default="reading-original")
    ct.add_argument("--pack-version", default=None)
    ct.add_argument("--preview", action="store_true", help="UNREVIEWED drafts into a labelled fixture pack for sideloading onto a test device")
    au = sub.add_parser("audio", help="Phase 9: audio review drafts (curriculum/audio) and audio packs")
    au.add_argument("action", choices=["register", "validate", "coverage", "build", "check-pack"])
    au.add_argument("--root", default="curriculum")
    au.add_argument("--store", default="processed")
    au.add_argument("--pack-id", default="audio-original")
    au.add_argument("--pack-version", default=None)
    au.add_argument("--reading-pack", help="reading pack directory the clips belong to")
    au.add_argument("--pack", help="check-pack: audio pack directory")
    au.add_argument("--require-real", action="store_true")
    au.add_argument("--preview", action="store_true", help="UNREVIEWED/generated audio into a labelled fixture pack for a test device")
    for a_, h_ in (("--lang", "en|zh"), ("--slug", "passage slug"), ("--locale", "en-US|en-GB|zh-TW"), ("--origin", "recorded|tts-generated"), ("--clips-dir", "folder of <ord>.wav and/or whole.wav"),
                   ("--license", ""), ("--attribution", ""), ("--source", ""), ("--speaker", ""), ("--voice", ""), ("--engine", "")):
        au.add_argument(a_, help=h_ or None)
    gr = sub.add_parser("grammar", help="Phase 10: grammar drafts (curriculum/grammar) and grammar packs")
    gr.add_argument("action", choices=["validate", "resolve", "coverage", "build", "check-pack"])
    gr.add_argument("--root", default="curriculum")
    gr.add_argument("--store", default="processed")
    gr.add_argument("--pack-id", default="grammar-original")
    gr.add_argument("--pack-version", default=None)
    gr.add_argument("--dictionary", help="dictionary pack directory (related vocabulary is resolved/checked against it)")
    gr.add_argument("--reading-pack", help="reading pack directory (related passages are checked against it)")
    gr.add_argument("--pack", help="check-pack: grammar pack directory")
    gr.add_argument("--require-real", action="store_true")
    gr.add_argument("--preview", action="store_true", help="UNREVIEWED drafts into a labelled fixture pack for a test device")
    un = sub.add_parser("units", help="Phase 11: curriculum units (curriculum/paths) and curriculum packs")
    un.add_argument("action", choices=["validate", "resolve", "coverage", "build", "check-pack"])
    un.add_argument("--root", default="curriculum")
    un.add_argument("--store", default="processed")
    un.add_argument("--pack-id", default="curriculum-original")
    un.add_argument("--pack-version", default=None)
    un.add_argument("--dictionary")
    un.add_argument("--reading-pack")
    un.add_argument("--grammar-pack")
    un.add_argument("--pack")
    un.add_argument("--require-real", action="store_true")
    un.add_argument("--preview", action="store_true", help="UNREVIEWED drafts into a labelled fixture pack for a test device")
    cu = sub.add_parser("curriculum", help="generate/validate/summarize English starter lists (slice C)")
    cu.add_argument("--candidates", default="curriculum/en/_candidates")
    cu.add_argument("--out", default="curriculum/en")
    cu.add_argument("--themes", default="taxonomy/starter_themes.csv")
    cu.add_argument("--pack", help="dictionary pack directory: keys must resolve in it")
    cu.add_argument("--build-pack", action="store_true", help="build a learning pack from approved (keep) rows only")
    cu.add_argument("--store", default="processed")
    cu.add_argument("--raw", default="raw")
    cu.add_argument("--pack-version")
    cu.add_argument("--checklist", action="store_true", help="write the printable review checklist")
    cu.add_argument("--checklist-out", default="docs/reviews/starter-review-checklist.md")
    cu.add_argument("--generate", action="store_true", help="create or refresh the lists from candidates")
    rv = sub.add_parser("review-server", help="local review tool for the starter lists (127.0.0.1 only)")
    rv.add_argument("--root", default="curriculum")
    rv.add_argument("--dictionary", help="dictionary pack directory: shows vocabulary candidates in the reading review")
    rv.add_argument("--port", type=int, default=8765)
    try:
        args = parser.parse_args(argv)
    except SystemExit as e:
        return int(e.code or 0)
    try:
        if args.cmd == "topics":
            return run_topics(args)
        if args.cmd == "oewn-report":
            return run_oewn_report(args)
        if args.cmd == "review-server":
            return run_review_server(args)
        if args.cmd == "curriculum":
            return run_curriculum(args)
        if args.cmd == "build-learning":
            return run_build_learning(args)
        if args.cmd == "validate-learning":
            return run_validate_learning(args)
        if args.cmd == "content":
            if args.action == "build" and not args.pack_version:
                args.pack_version = datetime.date.today().strftime("%Y%m%d")
            return run_content(args)
        if args.cmd == "audio":
            if args.action == "build" and not args.pack_version:
                args.pack_version = datetime.date.today().strftime("%Y%m%d")
            return run_audio(args)
        if args.cmd == "grammar":
            if args.action == "build" and not args.pack_version:
                args.pack_version = datetime.date.today().strftime("%Y%m%d")
            return run_grammar(args)
        if args.cmd == "units":
            if args.action == "build" and not args.pack_version:
                args.pack_version = datetime.date.today().strftime("%Y%m%d")
            return run_units(args)
        if args.cmd == "bundle":
            print(json.dumps(build_bundle([Path(p) for p in args.packs], Path(args.out), preview=args.preview), indent=1))
            return 0
        if args.cmd == "build-reading":
            return run_build_reading(args)
        if args.cmd == "validate-reading":
            return run_validate_reading(args)
        return run_derive_device(args) if args.cmd == "derive-device" else run_build(args)
    except UsageError as e:
        print(f"usage error: {e}", file=sys.stderr)
        return 2
    except (BuildError, PackError, ValueError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
