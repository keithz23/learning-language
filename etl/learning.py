"""Phase 6.2 slice B: learning pack (learning.sqlite) builder and validator.

A learning pack holds curated structure (topics, lessons) that points at dictionary lexemes by
stable id. It is a different pack kind from the dictionary pack: it never goes through
etl.pack.validate_pack (which refuses unknown tables by design) and has its own validator here.
Packs are untrusted input: nothing from a pack is executed.
"""
import json
import os
import re
import shutil
import sqlite3
import uuid
from pathlib import Path

from etl.hashing import sha256_file
from etl.identity import stable_id
from etl.pack import PackError, _is_int, _is_safe_name, _safe_artifact_path
from etl.sqlite_ro import connect_readonly

FORMAT_VERSION = 1
SCHEMA_VERSION = "1"
KIND = "learning"
MANIFEST = "manifest.json"
DB_NAME = "learning.sqlite"
ROOT = Path(__file__).resolve().parent.parent
LEARNING_SQL = ROOT / "data" / "schema" / "learning.sql"
EVIDENCE = ("source", "mapped", "reviewed", "inferred")
CURATED_SCALE = "starter-curated"
CURATED_LABEL = "Starter (curated)"
OFFICIAL_PREFIXES = ("tocfl", "tbcl", "toeic")
REQUIRED_KEYS = ["formatVersion", "packKind", "schemaVersion", "packId", "packVersion", "locales",
                 "fixture", "redistributable", "dictionaryPack", "sourceReleases", "artifacts"]
META_KEYS = {"schema_version", "pack_id", "pack_version", "fixture", "redistributable"}
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
MAX_DB_BYTES = 64 * 1024 * 1024


def _bool(v) -> str:
    return "true" if v else "false"


def create_learning_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool,
                       redistributable: bool) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(LEARNING_SQL.read_text(encoding="utf-8"))
        conn.execute("PRAGMA foreign_keys=ON")
        with conn:
            conn.executemany("INSERT INTO lp_meta(key,value) VALUES(?,?)", [
                ("schema_version", SCHEMA_VERSION), ("pack_id", pack_id),
                ("pack_version", pack_version), ("fixture", _bool(fixture)),
                ("redistributable", _bool(redistributable))])
    except Exception:
        conn.close()
        raise
    return conn


# ---------------------------------------------------------------- writing a spec into a database

def _need(d: dict, key: str, where: str):
    if not isinstance(d, dict) or key not in d or d[key] in (None, ""):
        raise PackError(f"spec: {where} is missing {key!r}")
    return d[key]


def _evidence_fields(d: dict, where: str, releases: dict, records: dict, con) -> tuple:
    ev = _need(d, "evidence", where)
    if ev not in EVIDENCE:
        raise PackError(f"spec: {where}: evidence {ev!r} not allowed (expected one of {EVIDENCE})")
    rule, by, on = d.get("ruleId"), d.get("reviewedBy"), d.get("reviewedOn")
    if on is not None and not _DATE.fullmatch(str(on)):
        raise PackError(f"spec: {where}: reviewedOn must be YYYY-MM-DD")
    srid = None
    src = d.get("source")
    if src is not None:
        slug = _need(src, "release", f"{where}.source")
        key = _need(src, "key", f"{where}.source")
        if slug not in releases:
            raise PackError(f"spec: {where}: unknown source release {slug!r}")
        srid = stable_id(releases[slug], key)
        if srid not in records:
            records[srid] = True
            con.execute("INSERT INTO source_record(id,release_id,source_key,locator) VALUES(?,?,?,?)",
                        (srid, releases[slug], key, src.get("locator")))
    return ev, rule, srid, by, on


def write_spec(con: sqlite3.Connection, spec: dict) -> dict:
    """Insert a learning-pack spec. Returns row counts. Raises PackError on a malformed spec."""
    counts = {"releases": 0, "topics": 0, "members": 0, "lessons": 0, "items": 0}
    releases, records, topics = {}, {}, {}
    try:
        with con:
            for r in spec.get("sourceReleases", []):
                w = f"sourceReleases[{r.get('slug')!r}]"
                slug, ver, sha = (_need(r, "slug", w), _need(r, "version", w), _need(r, "sha256", w))
                if not isinstance(r.get("redistributable"), bool):
                    raise PackError(f"spec: {w}: redistributable must be true or false")
                rid = stable_id("learning-release", slug, ver, sha)
                releases[slug] = rid
                con.execute(
                    "INSERT INTO source_release(id,source_slug,release_version,source_url,license,"
                    "attribution,redistributable,input_sha256,retrieved_at) VALUES(?,?,?,?,?,?,?,?,?)",
                    (rid, slug, ver, r.get("url"), _need(r, "license", w), _need(r, "attribution", w),
                     1 if r["redistributable"] else 0, sha, _need(r, "retrievedAt", w)))
                counts["releases"] += 1
            for t in spec.get("topics", []):
                slug = _need(t, "slug", "topics[]")
                tid = stable_id("learning-topic", slug)
                topics[slug] = tid
            for t in spec.get("topics", []):
                con.execute(
                    "INSERT INTO topic(id,slug,language_code,title_en,title_zh,title_vi,parent_id,order_no)"
                    " VALUES(?,?,?,?,?,?,?,?)",
                    (topics[t["slug"]], t["slug"], _need(t, "language", f"topic {t['slug']}"),
                     _need(t, "titleEn", f"topic {t['slug']}"), t.get("titleZh"), t.get("titleVi"),
                     topics[t["parent"]] if t.get("parent") else None, int(t.get("order", 0))))
                counts["topics"] += 1
            for m in spec.get("members", []):
                w = f"member {m.get('topic')!r}/{m.get('lexemeRef')!r}"
                if m.get("topic") not in topics:
                    raise PackError(f"spec: {w}: unknown topic")
                ev, rule, srid, by, on = _evidence_fields(m, w, releases, records, con)
                con.execute(
                    "INSERT INTO topic_member(topic_id,lexeme_ref,evidence,rule_id,source_record_id,"
                    "reviewed_by,reviewed_on) VALUES(?,?,?,?,?,?,?)",
                    (topics[m["topic"]], _need(m, "lexemeRef", w), ev, rule, srid, by, on))
                counts["members"] += 1
            for ls in spec.get("lessons", []):
                w = f"lesson {ls.get('slug')!r}"
                lid = stable_id("learning-lesson", _need(ls, "slug", w))
                tslug = ls.get("topic")
                if tslug is not None and tslug not in topics:
                    raise PackError(f"spec: {w}: unknown topic {tslug!r}")
                con.execute(
                    "INSERT INTO lesson(id,slug,language_code,title_en,title_zh,level_scale,level_label,"
                    "curation_label,topic_id,order_no) VALUES(?,?,?,?,?,?,?,?,?,?)",
                    (lid, ls["slug"], _need(ls, "language", w), _need(ls, "titleEn", w), ls.get("titleZh"),
                     ls.get("levelScale"), ls.get("levelLabel"), ls.get("curationLabel"),
                     topics[tslug] if tslug else None, int(ls.get("order", 0))))
                counts["lessons"] += 1
                for ord_, it in enumerate(ls.get("items", [])):
                    iw = f"{w} item {ord_}"
                    ev, rule, srid, by, on = _evidence_fields(it, iw, releases, records, con)
                    g = it.get("teachGloss") or {}
                    con.execute(
                        "INSERT INTO lesson_item(lesson_id,ord,lexeme_ref,sense_ref,teach_gloss_text,"
                        "teach_gloss_lang,teach_gloss_evidence,sentence_ref,evidence,rule_id,"
                        "source_record_id,reviewed_by,reviewed_on) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (lid, ord_, _need(it, "lexemeRef", iw), it.get("senseRef"), g.get("text"),
                         g.get("lang"), g.get("evidence"), it.get("sentenceRef"), ev, rule, srid, by, on))
                    counts["items"] += 1
    except sqlite3.IntegrityError as e:
        raise PackError(f"spec violates the learning schema: {e}") from None
    return counts


# ---------------------------------------------------------------- building a pack directory

def _dictionary_ref(dictionary_pack_dir: Path | None, spec: dict) -> dict:
    if dictionary_pack_dir is not None:
        m = json.loads((Path(dictionary_pack_dir) / MANIFEST).read_text(encoding="utf-8"))
        base = (m.get("derivedFrom") or {}).get("packId", m["packId"])
        return {"packId": base, "minPackVersion": str(m["packVersion"]), "schemaVersion": m["schemaVersion"]}
    d = spec.get("dictionaryPack")
    if not (isinstance(d, dict) and isinstance(d.get("packId"), str) and isinstance(d.get("minPackVersion"), str)):
        raise PackError("spec: dictionaryPack {packId, minPackVersion} is required when no dictionary pack is given")
    return {"packId": d["packId"], "minPackVersion": d["minPackVersion"], "schemaVersion": d.get("schemaVersion", 2)}


def build_learning_pack(store_root: Path, spec: dict, *, dictionary_pack_dir: Path | None = None,
                        require_real: bool = False) -> Path:
    pack_id, pack_version = spec.get("packId"), spec.get("packVersion")
    for label, value in (("packId", pack_id), ("packVersion", pack_version)):
        if not _is_safe_name(value):
            raise PackError(f"unsafe {label}: {value!r}")
    fixture = bool(spec.get("fixture", False))
    releases = spec.get("sourceReleases", [])
    redistributable = bool(spec.get("redistributable", False))
    if redistributable and any(r.get("redistributable") is not True for r in releases):
        raise PackError("spec: redistributable pack lists a source that is not redistributable")
    store_root = Path(store_root)
    target = store_root / pack_id / pack_version
    if target.exists() or target.is_symlink():
        raise PackError(f"target pack already exists: {target}")
    tmp = store_root / f".tmp-{uuid.uuid4().hex}"
    made_pack_dir = False
    try:
        tmp.mkdir(parents=True)
        db = tmp / DB_NAME
        con = create_learning_db(db, pack_id=pack_id, pack_version=pack_version, fixture=fixture,
                                 redistributable=redistributable)
        try:
            write_spec(con, spec)
        finally:
            con.close()
        manifest = {
            "formatVersion": FORMAT_VERSION, "packKind": KIND, "schemaVersion": int(SCHEMA_VERSION),
            "packId": pack_id, "packVersion": pack_version,
            "locales": sorted(set(spec.get("locales", []))), "fixture": fixture,
            "redistributable": redistributable,
            "dictionaryPack": _dictionary_ref(dictionary_pack_dir, spec),
            "sourceReleases": [{"slug": r["slug"], "version": r["version"], "sha256": r["sha256"]}
                               for r in releases],
            "artifacts": [{"path": DB_NAME, "sha256": sha256_file(db), "bytes": db.stat().st_size}],
        }
        (tmp / MANIFEST).write_text(json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False) + "\n",
                                    encoding="utf-8")
        validate_learning_pack(tmp, dictionary_pack_dir, require_real=require_real)
        parent = store_root / pack_id
        if not parent.exists():
            parent.mkdir()
            made_pack_dir = True
        os.rename(tmp, target)
        return target
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        if made_pack_dir:
            try:
                (store_root / pack_id).rmdir()
            except OSError:
                pass
        raise


# ---------------------------------------------------------------- validating a pack directory

def _load_manifest(pack_dir: Path) -> dict:
    if os.path.islink(pack_dir / MANIFEST):
        raise PackError("manifest.json is a symlink")
    try:
        m = json.loads((pack_dir / MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise PackError(f"manifest unreadable: {e}") from None
    if not isinstance(m, dict):
        raise PackError("manifest is not a JSON object")
    for k in REQUIRED_KEYS:
        if k not in m:
            raise PackError(f"manifest missing key: {k}")
    extra = sorted(set(m) - set(REQUIRED_KEYS))
    if extra:
        raise PackError(f"manifest has unexpected keys: {extra}")
    return m


def _check_manifest(m: dict) -> None:
    if m["packKind"] != KIND:
        raise PackError(f"not a learning pack: packKind={m['packKind']!r}")
    if not _is_int(m["formatVersion"]) or m["formatVersion"] != FORMAT_VERSION:
        raise PackError(f"unsupported formatVersion: {m['formatVersion']!r}")
    if not _is_int(m["schemaVersion"]) or str(m["schemaVersion"]) != SCHEMA_VERSION:
        raise PackError(f"unsupported schemaVersion: {m['schemaVersion']!r}")
    for k in ("packId", "packVersion"):
        if not _is_safe_name(m[k]):
            raise PackError(f"{k} must be a safe name: {m[k]!r}")
    if not isinstance(m["fixture"], bool) or not isinstance(m["redistributable"], bool):
        raise PackError("fixture and redistributable must be booleans")
    if not isinstance(m["locales"], list) or not all(isinstance(x, str) for x in m["locales"]):
        raise PackError("locales must be a list of strings")
    d = m["dictionaryPack"]
    if not (isinstance(d, dict) and isinstance(d.get("packId"), str) and isinstance(d.get("minPackVersion"), str)):
        raise PackError("dictionaryPack must be {packId, minPackVersion}")
    sr = m["sourceReleases"]
    if not isinstance(sr, list) or not all(isinstance(r, dict) and all(isinstance(r.get(k), str)
                                           for k in ("slug", "version", "sha256")) for r in sr):
        raise PackError("sourceReleases must be a list of {slug, version, sha256}")
    arts = m["artifacts"]
    if not (isinstance(arts, list) and len(arts) == 1 and isinstance(arts[0], dict)):
        raise PackError("a learning pack has exactly one artifact")
    a = arts[0]
    if a.get("path") != DB_NAME or not isinstance(a.get("sha256"), str) or not _is_int(a.get("bytes")):
        raise PackError(f"artifact must be {{path: {DB_NAME!r}, sha256, bytes}}")


def _reference_schema() -> list:
    ref = sqlite3.connect(":memory:")
    try:
        ref.executescript(LEARNING_SQL.read_text(encoding="utf-8"))
        return sorted(ref.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"
                                  " OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
    finally:
        ref.close()


def _resolve_refs(dict_con: sqlite3.Connection, refs: set) -> dict:
    """ref -> ('active'|'redirected', lexeme_id) or None, by the same algorithm as etl.resolve."""
    out, pending = {}, list(refs)
    existing = set()
    for i in range(0, len(pending), 400):
        chunk = pending[i:i + 400]
        q = ",".join("?" * len(chunk))
        existing.update(r[0] for r in dict_con.execute(f"SELECT id FROM lexeme WHERE id IN ({q})", chunk))
    for r in refs:
        if r in existing:
            out[r] = ("active", r)
            continue
        seen, cur, hit = {r}, r, None
        for _ in range(10):
            row = dict_con.execute("SELECT new_id FROM content_redirect WHERE old_id=?", (cur,)).fetchone()
            if row is None:
                break
            cur = row[0]
            if cur in seen:
                break
            seen.add(cur)
            if dict_con.execute("SELECT 1 FROM lexeme WHERE id=?", (cur,)).fetchone():
                hit = ("redirected", cur)
                break
        out[r] = hit
    return out


def _check_refs(con: sqlite3.Connection, dictionary_pack_dir: Path, m: dict) -> dict:
    ddir = Path(dictionary_pack_dir)
    try:
        dm = json.loads((ddir / MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise PackError(f"dictionary manifest unreadable: {e}") from None
    want = m["dictionaryPack"]
    have_ids = {dm.get("packId"), (dm.get("derivedFrom") or {}).get("packId")}
    if want["packId"] not in have_ids:
        raise PackError(f"dictionary pack {dm.get('packId')!r} is not the one this pack was built for "
                        f"({want['packId']!r})")
    mv, dv = want["minPackVersion"], str(dm.get("packVersion"))
    if (mv.isdigit() and dv.isdigit() and int(dv) < int(mv)) or (not (mv.isdigit() and dv.isdigit()) and dv != mv):
        raise PackError(f"dictionary pack version {dv!r} is older than required {mv!r}")
    db = ddir / "content.sqlite"
    if not db.is_file():
        raise PackError(f"no content.sqlite in {ddir}")
    dcon = connect_readonly(db)
    try:
        items = con.execute("SELECT lexeme_ref, sense_ref, sentence_ref FROM lesson_item").fetchall()
        refs = {r[0] for r in con.execute("SELECT lexeme_ref FROM topic_member")} | {i[0] for i in items}
        res = _resolve_refs(dcon, refs)
        unresolved = sorted(r for r, v in res.items() if v is None)
        bad_sense = []
        for lex, sense, sent in items:
            target = res.get(lex)
            if sense and target:
                row = dcon.execute("SELECT lexeme_id FROM sense WHERE id=?", (sense,)).fetchone()
                if row is None or row[0] != target[1]:
                    bad_sense.append(sense)
            if sent and dcon.execute("SELECT 1 FROM sentence WHERE id=?", (sent,)).fetchone() is None:
                bad_sense.append(sent)
    finally:
        dcon.close()
    report = {"checked": len(refs), "active": sum(1 for v in res.values() if v and v[0] == "active"),
              "redirected": sum(1 for v in res.values() if v and v[0] == "redirected"),
              "unresolved": unresolved, "bad_sense_or_sentence_refs": sorted(set(bad_sense))}
    if unresolved:
        raise PackError(f"{len(unresolved)} lexeme_ref(s) do not resolve in the dictionary pack, e.g. {unresolved[:3]}")
    if report["bad_sense_or_sentence_refs"]:
        raise PackError(f"sense/sentence refs do not match the dictionary pack: {report['bad_sense_or_sentence_refs'][:3]}")
    return report


def validate_learning_pack(pack_dir: Path, dictionary_pack_dir: Path | None = None, *,
                           require_real: bool = False, shippable: bool = True) -> dict:
    """Validate a learning pack directory. Returns a report; raises PackError on any violation.

    shippable: reject 'inferred' evidence (a heuristic never shown as fact).
    require_real: reject fixture packs.
    """
    pack_dir = Path(pack_dir)
    if not pack_dir.is_dir() or os.path.islink(pack_dir):
        raise PackError(f"not a pack directory: {pack_dir}")
    m = _load_manifest(pack_dir)
    _check_manifest(m)
    if require_real and m["fixture"]:
        raise PackError("fixture pack refused (require_real)")
    path = _safe_artifact_path(pack_dir, DB_NAME)
    if not path.is_file():
        raise PackError(f"artifact missing: {DB_NAME}")
    entries = sorted(p.name for p in pack_dir.iterdir())
    if entries != sorted([DB_NAME, MANIFEST]):
        raise PackError(f"unexpected files in pack directory: {entries}")
    size = path.stat().st_size
    if size > MAX_DB_BYTES:
        raise PackError(f"database larger than {MAX_DB_BYTES} bytes")
    a = m["artifacts"][0]
    if size != a["bytes"]:
        raise PackError(f"size mismatch for {DB_NAME}")
    if sha256_file(path) != a["sha256"]:
        raise PackError(f"hash mismatch for {DB_NAME}")
    try:
        con = connect_readonly(path)
    except sqlite3.Error as e:
        raise PackError(f"cannot open database: {e}") from None
    try:
        try:
            if con.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise PackError("integrity_check failed")
            if con.execute("PRAGMA foreign_key_check").fetchall():
                raise PackError("foreign_key_check reported violations")
            got = sorted(con.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"
                                     " OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
        except sqlite3.DatabaseError as e:
            raise PackError(f"not a valid SQLite database: {e}") from None
        if got != _reference_schema():
            raise PackError("database schema does not match data/schema/learning.sql")
        meta = dict(con.execute("SELECT key,value FROM lp_meta").fetchall())
        if set(meta) != META_KEYS:
            raise PackError(f"lp_meta keys are {sorted(meta)}, expected {sorted(META_KEYS)}")
        expect = {"schema_version": SCHEMA_VERSION, "pack_id": m["packId"], "pack_version": m["packVersion"],
                  "fixture": _bool(m["fixture"]), "redistributable": _bool(m["redistributable"])}
        if meta != expect:
            raise PackError("lp_meta does not match the manifest")
        report = _check_content(con, m, shippable)
        if dictionary_pack_dir is not None:
            report["refs"] = _check_refs(con, dictionary_pack_dir, m)
        return report
    finally:
        con.close()


def _check_content(con: sqlite3.Connection, m: dict, shippable: bool) -> dict:
    q = lambda s, *a: con.execute(s, a).fetchall()
    rel = q("SELECT source_slug,release_version,input_sha256,redistributable FROM source_release")
    if sorted((r[0], r[1], r[2]) for r in rel) != sorted((s["slug"], s["version"], s["sha256"])
                                                         for s in m["sourceReleases"]):
        raise PackError("source releases in the database do not match the manifest")
    if m["redistributable"] and any(r[3] == 0 for r in rel):
        raise PackError("redistributable pack contains a non-redistributable source")
    if q("SELECT 1 FROM source_record sr LEFT JOIN source_release r ON r.id=sr.release_id WHERE r.id IS NULL"):
        raise PackError("source_record without a release")
    for table in ("topic_member", "lesson_item"):
        if shippable and q(f"SELECT 1 FROM {table} WHERE evidence='inferred' LIMIT 1"):
            raise PackError(f"{table} contains 'inferred' evidence in a shippable pack")
        for (on,) in q(f"SELECT reviewed_on FROM {table} WHERE reviewed_on IS NOT NULL"):
            if not _DATE.fullmatch(on):
                raise PackError(f"{table}.reviewed_on is not YYYY-MM-DD: {on!r}")
    scales = {r[0].lower() for r in q("SELECT source_slug FROM source_release")}
    for slug, scale, label, cur in q("SELECT slug,level_scale,level_label,curation_label FROM lesson"):
        if scale is None:
            continue
        if scale == CURATED_SCALE:
            if cur != CURATED_LABEL:
                raise PackError(f"lesson {slug!r}: scale {CURATED_SCALE!r} requires curation_label {CURATED_LABEL!r}")
        elif scale.lower() not in scales:
            hint = " (official-looking label without a matching source)" if scale.lower().startswith(OFFICIAL_PREFIXES) else ""
            raise PackError(f"lesson {slug!r}: level scale {scale!r} has no matching source release{hint}")
    for slug, lang, tlang in q("SELECT l.slug,l.language_code,t.language_code FROM lesson l "
                               "JOIN topic t ON t.id=l.topic_id"):
        if lang != tlang:
            raise PackError(f"lesson {slug!r} language differs from its topic")
    for lid, slug, n, mx in q("SELECT l.id,l.slug,COUNT(i.ord),MAX(i.ord) FROM lesson l "
                              "LEFT JOIN lesson_item i ON i.lesson_id=l.id GROUP BY l.id"):
        if n == 0:
            raise PackError(f"lesson {slug!r} has no items")
        if mx != n - 1:
            raise PackError(f"lesson {slug!r} item order is not 0..{n - 1}")
    count = lambda t: q(f"SELECT COUNT(*) FROM {t}")[0][0]
    return {"fixture": m["fixture"], "redistributable": m["redistributable"],
            "counts": {t: count(t) for t in ("source_release", "topic", "topic_member", "lesson", "lesson_item")}}


# ---------------------------------------------------------------- assembling a spec from slice A

def topic_spec_parts(entries, tmap, release_slug: str) -> tuple:
    """Topics and members (evidence 'mapped') from slice A output. No title is invented: a topic's
    English title is the source label of its first map row."""
    titles = {}
    for r in tmap.by_key.values():
        if r["kind"] == "topic":
            titles.setdefault(r["topic_slug"], r["source_label"])
    used = {}
    members = []
    for e in sorted(entries.values(), key=lambda x: x["lexeme_key"]):
        seen = set()
        for t in e["tags"]:
            if t["class"] != "topic" or t["slug"] in seen:
                continue
            seen.add(t["slug"])
            used[t["slug"]] = True
            members.append({"topic": t["slug"], "lexemeRef": e["lexeme_id"], "evidence": "mapped",
                            "ruleId": t["rule_id"],
                            "source": {"release": release_slug, "key": e["source_key"],
                                       "locator": t["locator"]}})
    topics = [{"slug": s, "language": "en", "titleEn": titles[s]} for s in sorted(used)]
    return topics, members
