"""Phase 8 slice A: reading pack (reading.sqlite) builder and validator.

A reading pack holds approved reading passages (paragraphs, sentences, vocabulary references by stable lexeme id,
comprehension questions). It is its own pack kind so learning packs (schema v1) are untouched. Content that is not
approved cannot enter a pack: the builder refuses it and the database schema cannot store it. Packs are untrusted input.
"""
import json
import math
import os
import re
import shutil
import sqlite3
import uuid
from pathlib import Path

from etl import learning as L
from etl.hashing import sha256_file
from etl.identity import stable_id
from etl.pack import PackError, _is_int, _is_safe_name, _safe_artifact_path
from etl.sqlite_ro import connect_readonly

FORMAT_VERSION = 1
SCHEMA_VERSION = "1"
KIND = "reading"
MANIFEST = "manifest.json"
DB_NAME = "reading.sqlite"
READING_SQL = L.ROOT / "data" / "schema" / "reading.sql"
CURATED_SCALE = "reading-curated"
CURATED_LABEL = "Reading (curated)"
SHOWN_EVIDENCE = ("source", "mapped", "reviewed")
QUESTION_EVIDENCE = ("source", "reviewed")
KINDS = ("mcq", "tf", "vocab", "cloze")
META_KEYS = {"schema_version", "pack_id", "pack_version", "fixture", "redistributable"}
MAX_DB_BYTES = 64 * 1024 * 1024
# Estimated learner reading speed. An estimate shown as "about N min", never as a measurement.
UNITS_PER_MINUTE = {"en": 120, "zh": 150}
_EN_WORD = re.compile(r"[A-Za-z]+(?:['’-][A-Za-z]+)*")
_CJK = re.compile(r"[㐀-䶿一-鿿豈-﫿]")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
CLOZE_BLANK = "____"


def count_units(lang: str, text: str) -> int:
    return len(_EN_WORD.findall(text)) if lang == "en" else len(_CJK.findall(text))


def est_minutes(lang: str, units: int) -> int:
    return max(1, round(units / UNITS_PER_MINUTE[lang]))


def create_reading_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool,
                      redistributable: bool) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(READING_SQL.read_text(encoding="utf-8"))
        conn.execute("PRAGMA foreign_keys=ON")
        with conn:
            conn.executemany("INSERT INTO rd_meta(key,value) VALUES(?,?)", [
                ("schema_version", SCHEMA_VERSION), ("pack_id", pack_id), ("pack_version", pack_version),
                ("fixture", L._bool(fixture)), ("redistributable", L._bool(redistributable))])
    except Exception:
        conn.close()
        raise
    return conn


# ---------------------------------------------------------------- writing a spec into a database

def _review(d: dict, where: str) -> tuple:
    r = d.get("review")
    if not isinstance(r, dict):
        raise PackError(f"spec: {where} has no review block; only approved content can enter a pack")
    status = r.get("status")
    if status != "approved":
        raise PackError(f"spec: {where} is not approved (status={status!r}); pending, rejected and unsure content "
                        f"cannot enter a pack")
    by, on = r.get("by"), r.get("on")
    if not by or not isinstance(by, str) or not _DATE.fullmatch(str(on or "")):
        raise PackError(f"spec: {where}: an approved passage needs review.by and review.on (YYYY-MM-DD)")
    return by, on


def _sentences(p: dict, where: str) -> list:
    paras = p.get("paragraphs")
    if not isinstance(paras, list) or not paras:
        raise PackError(f"spec: {where} has no paragraphs")
    out = []
    for pi, para in enumerate(paras):
        if not isinstance(para, list) or not para:
            raise PackError(f"spec: {where}: paragraph {pi} is empty")
        for s in para:
            d = {"text": s} if isinstance(s, str) else s
            text = _need_str(d, "text", f"{where} paragraph {pi}")
            tr = d.get("translation")
            if tr is not None and not (isinstance(tr, dict) and tr.get("text") and tr.get("lang")
                                       and tr.get("evidence") in QUESTION_EVIDENCE):
                raise PackError(f"spec: {where}: a translation needs text, lang and evidence source|reviewed")
            out.append((pi, text.strip(), tr))
    return out


def _need_str(d, key, where) -> str:
    v = L._need(d, key, where)
    if not isinstance(v, str) or not v.strip():
        raise PackError(f"spec: {where}: {key!r} must be a non-empty string")
    return v


def _question(con, pid: str, ord_: int, q: dict, where: str, n_sent: int, releases, records) -> None:
    kind = q.get("kind")
    if kind not in KINDS:
        raise PackError(f"spec: {where}: question kind {kind!r} not one of {KINDS}")
    prompt, expl = _need_str(q, "prompt", where), _need_str(q, "explanation", where)
    so = q.get("sentence")
    if so is not None and not (_is_int(so) and 0 <= so < n_sent):
        raise PackError(f"spec: {where}: sentence index {so!r} is outside the passage")
    ev = L._need(q, "evidence", where)
    if ev not in QUESTION_EVIDENCE:
        raise PackError(f"spec: {where}: question evidence {ev!r} not allowed (source|reviewed); generated questions never ship")
    _, _, srid, by, on = L._evidence_fields(q, where, releases, records, con)
    ch = q.get("choices")
    if not isinstance(ch, list) or not all(isinstance(c, dict) and isinstance(c.get("text"), str) and c["text"].strip()
                                           and isinstance(c.get("correct"), bool) for c in ch):
        raise PackError(f"spec: {where}: choices must be a list of {{text, correct}}")
    ok = sum(1 for c in ch if c["correct"])
    if kind == "cloze":
        if CLOZE_BLANK not in prompt:
            raise PackError(f"spec: {where}: a cloze prompt must contain {CLOZE_BLANK!r}")
        if not ch or ok != len(ch):
            raise PackError(f"spec: {where}: cloze choices are the accepted answers, so all must be correct")
    else:
        lo, hi = (2, 2) if kind == "tf" else (2, 6)
        if not lo <= len(ch) <= hi or ok != 1:
            raise PackError(f"spec: {where}: a {kind} question needs {lo}-{hi} choices with exactly one correct")
        if len({c["text"].strip() for c in ch}) != len(ch):
            raise PackError(f"spec: {where}: duplicate choice text")
    con.execute("INSERT INTO question(passage_id,ord,kind,prompt,explanation,sentence_ord,lexeme_ref,evidence,"
                "source_record_id,reviewed_by,reviewed_on) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (pid, ord_, kind, prompt.strip(), expl.strip(), so, q.get("lexemeRef"), ev, srid, by, on))
    for i, c in enumerate(ch):
        con.execute("INSERT INTO choice(passage_id,q_ord,ord,text,is_correct) VALUES(?,?,?,?,?)",
                    (pid, ord_, i, c["text"].strip(), 1 if c["correct"] else 0))


def write_spec(con: sqlite3.Connection, spec: dict) -> dict:
    """Insert a reading-pack spec. Returns row counts. Raises PackError on a malformed or unapproved spec."""
    counts = {"releases": 0, "topics": 0, "passages": 0, "sentences": 0, "vocab": 0, "questions": 0}
    releases, records, topics = {}, {}, {}
    try:
        with con:
            for r in spec.get("sourceReleases", []):
                w = f"sourceReleases[{r.get('slug')!r}]"
                slug, ver, sha = (L._need(r, "slug", w), L._need(r, "version", w), L._need(r, "sha256", w))
                if not isinstance(r.get("redistributable"), bool):
                    raise PackError(f"spec: {w}: redistributable must be true or false")
                rid = stable_id("reading-release", slug, ver, sha)
                releases[slug] = rid
                con.execute(
                    "INSERT INTO source_release(id,source_slug,release_version,source_url,license,attribution,"
                    "redistributable,input_sha256,retrieved_at) VALUES(?,?,?,?,?,?,?,?,?)",
                    (rid, slug, ver, r.get("url"), L._need(r, "license", w), L._need(r, "attribution", w),
                     1 if r["redistributable"] else 0, sha, L._need(r, "retrievedAt", w)))
                counts["releases"] += 1
            for t in spec.get("topics", []):
                slug = L._need(t, "slug", "topics[]")
                topics[slug] = stable_id("reading-topic", slug)
                con.execute("INSERT INTO topic(id,slug,language_code,title_en,title_zh,order_no) VALUES(?,?,?,?,?,?)",
                            (topics[slug], slug, L._need(t, "language", f"topic {slug}"),
                             L._need(t, "titleEn", f"topic {slug}"), t.get("titleZh"), int(t.get("order", 0))))
                counts["topics"] += 1
            for p in spec.get("passages", []):
                slug = L._need(p, "slug", "passages[]")
                w = f"passage {slug!r}"
                by, on = _review(p, w)
                lang = L._need(p, "language", w)
                if lang not in UNITS_PER_MINUTE:
                    raise PackError(f"spec: {w}: language must be en or zh")
                tslug = p.get("topic")
                if tslug is not None and tslug not in topics:
                    raise PackError(f"spec: {w}: unknown topic {tslug!r}")
                src = L._need(p, "source", w)
                _, _, srid, _, _ = L._evidence_fields({"evidence": "source", "source": src}, w, releases, records, con)
                sents = _sentences(p, w)
                units = count_units(lang, " ".join(s[1] for s in sents))
                if units == 0:
                    raise PackError(f"spec: {w}: no {'words' if lang == 'en' else 'Chinese characters'} in the text")
                pid = stable_id("reading-passage", slug)
                con.execute(
                    "INSERT INTO passage(id,slug,language_code,title,title_alt,summary,topic_id,level_scale,level_label,"
                    "curation_label,unit_kind,unit_count,est_minutes,source_record_id,review_status,reviewed_by,"
                    "reviewed_on,order_no) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',?,?,?)",
                    (pid, slug, lang, _need_str(p, "title", w), p.get("titleAlt"), p.get("summary"),
                     topics[tslug] if tslug else None, p.get("levelScale"), p.get("levelLabel"), p.get("curationLabel"),
                     "word" if lang == "en" else "char", units, est_minutes(lang, units), srid, by, on,
                     int(p.get("order", 0))))
                counts["passages"] += 1
                for i, (para, text, tr) in enumerate(sents):
                    con.execute("INSERT INTO sentence(passage_id,ord,para_no,text,translation_text,translation_lang,"
                                "translation_evidence) VALUES(?,?,?,?,?,?,?)",
                                (pid, i, para, text, tr and tr["text"], tr and tr["lang"], tr and tr["evidence"]))
                    counts["sentences"] += 1
                seen = {}
                for v in p.get("vocab", []):
                    vw = f"{w} vocab {v.get('surface')!r}"
                    so = v.get("sentence")
                    if not (_is_int(so) and 0 <= so < len(sents)):
                        raise PackError(f"spec: {vw}: sentence index {so!r} is outside the passage")
                    surface = _need_str(v, "surface", vw)
                    if surface not in sents[so][1]:
                        raise PackError(f"spec: {vw}: surface form does not occur in sentence {so}")
                    ev, rule, vsrid, vby, von = L._evidence_fields(v, vw, releases, records, con)
                    if ev not in SHOWN_EVIDENCE:
                        raise PackError(f"spec: {vw}: evidence {ev!r} may not be stored in a reading pack")
                    n = seen[so] = seen.get(so, -1) + 1
                    con.execute("INSERT INTO passage_vocab(passage_id,sentence_ord,ord,surface,lexeme_ref,sense_ref,evidence,"
                                "rule_id,source_record_id,reviewed_by,reviewed_on) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                                (pid, so, n, surface, L._need(v, "lexemeRef", vw), v.get("senseRef"), ev, rule, vsrid, vby, von))
                    counts["vocab"] += 1
                for qi, q in enumerate(p.get("questions", [])):
                    _question(con, pid, qi, q, f"{w} question {qi}", len(sents), releases, records)
                    counts["questions"] += 1
    except sqlite3.IntegrityError as e:
        raise PackError(f"spec violates the reading schema: {e}") from None
    return counts


# ---------------------------------------------------------------- building a pack directory

def build_reading_pack(store_root: Path, spec: dict, *, dictionary_pack_dir: Path | None = None,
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
        con = create_reading_db(db, pack_id=pack_id, pack_version=pack_version, fixture=fixture,
                                redistributable=redistributable)
        try:
            write_spec(con, spec)
        finally:
            con.close()
        langs = sorted({p["language"] for p in spec.get("passages", [])})
        manifest = {
            "formatVersion": FORMAT_VERSION, "packKind": KIND, "schemaVersion": int(SCHEMA_VERSION),
            "packId": pack_id, "packVersion": pack_version, "locales": langs, "fixture": fixture,
            "redistributable": redistributable, "dictionaryPack": L._dictionary_ref(dictionary_pack_dir, spec),
            "sourceReleases": [{"slug": r["slug"], "version": r["version"], "sha256": r["sha256"]} for r in releases],
            "artifacts": [{"path": DB_NAME, "sha256": sha256_file(db), "bytes": db.stat().st_size}],
        }
        (tmp / MANIFEST).write_text(json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        validate_reading_pack(tmp, dictionary_pack_dir, require_real=require_real)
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

def _reference_schema() -> list:
    ref = sqlite3.connect(":memory:")
    try:
        ref.executescript(READING_SQL.read_text(encoding="utf-8"))
        return sorted(ref.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"
                                  " OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
    finally:
        ref.close()


def _check_manifest(m: dict) -> None:
    if m["packKind"] != KIND:
        raise PackError(f"not a reading pack: packKind={m['packKind']!r}")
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
    a = m["artifacts"]
    if not (isinstance(a, list) and len(a) == 1 and isinstance(a[0], dict)):
        raise PackError("a reading pack has exactly one artifact")
    if a[0].get("path") != DB_NAME or not isinstance(a[0].get("sha256"), str) or not _is_int(a[0].get("bytes")):
        raise PackError(f"artifact must be {{path: {DB_NAME!r}, sha256, bytes}}")


def validate_reading_pack(pack_dir: Path, dictionary_pack_dir: Path | None = None, *,
                          require_real: bool = False) -> dict:
    """Validate a reading pack directory. Returns a report; raises PackError on any violation."""
    pack_dir = Path(pack_dir)
    if not pack_dir.is_dir() or os.path.islink(pack_dir):
        raise PackError(f"not a pack directory: {pack_dir}")
    m = L._load_manifest(pack_dir)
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
            raise PackError("database schema does not match data/schema/reading.sql")
        meta = dict(con.execute("SELECT key,value FROM rd_meta").fetchall())
        if set(meta) != META_KEYS:
            raise PackError(f"rd_meta keys are {sorted(meta)}, expected {sorted(META_KEYS)}")
        expect = {"schema_version": SCHEMA_VERSION, "pack_id": m["packId"], "pack_version": m["packVersion"],
                  "fixture": L._bool(m["fixture"]), "redistributable": L._bool(m["redistributable"])}
        if meta != expect:
            raise PackError("rd_meta does not match the manifest")
        report = _check_content(con, m)
        if dictionary_pack_dir is not None:
            report["refs"] = _check_refs(con, dictionary_pack_dir, m)
        return report
    finally:
        con.close()


def _check_content(con: sqlite3.Connection, m: dict) -> dict:
    q = lambda s, *a: con.execute(s, a).fetchall()
    rel = q("SELECT source_slug,release_version,input_sha256,redistributable FROM source_release")
    if sorted((r[0], r[1], r[2]) for r in rel) != sorted((s["slug"], s["version"], s["sha256"]) for s in m["sourceReleases"]):
        raise PackError("source releases in the database do not match the manifest")
    if m["redistributable"] and any(r[3] == 0 for r in rel):
        raise PackError("redistributable pack contains a non-redistributable source")
    if q("SELECT 1 FROM source_record sr LEFT JOIN source_release r ON r.id=sr.release_id WHERE r.id IS NULL"):
        raise PackError("source_record without a release")
    for table, col in (("passage", "reviewed_on"), ("passage_vocab", "reviewed_on"), ("question", "reviewed_on")):
        for (on,) in q(f"SELECT {col} FROM {table} WHERE {col} IS NOT NULL"):
            if not _DATE.fullmatch(on):
                raise PackError(f"{table}.{col} is not YYYY-MM-DD: {on!r}")
    scales = {r[0].lower() for r in q("SELECT source_slug FROM source_release")}
    for slug, scale, cur in q("SELECT slug,level_scale,curation_label FROM passage WHERE level_scale IS NOT NULL"):
        if scale == CURATED_SCALE:
            if cur != CURATED_LABEL:
                raise PackError(f"passage {slug!r}: scale {CURATED_SCALE!r} requires curation_label {CURATED_LABEL!r}")
        elif scale.lower() not in scales:
            hint = " (official-looking label without a matching source)" if scale.lower().startswith(L.OFFICIAL_PREFIXES) else ""
            raise PackError(f"passage {slug!r}: level scale {scale!r} has no matching source release{hint}")
    for slug, lang, tlang in q("SELECT p.slug,p.language_code,t.language_code FROM passage p JOIN topic t ON t.id=p.topic_id"):
        if lang != tlang:
            raise PackError(f"passage {slug!r} language differs from its topic")
    for pid, slug, lang, units, mins in q("SELECT id,slug,language_code,unit_count,est_minutes FROM passage"):
        text = " ".join(r[0] for r in q("SELECT text FROM sentence WHERE passage_id=? ORDER BY ord", pid))
        if count_units(lang, text) != units or est_minutes(lang, units) != mins:
            raise PackError(f"passage {slug!r}: length or reading time does not match its text")
        ords = [r[0] for r in q("SELECT ord FROM sentence WHERE passage_id=? ORDER BY ord", pid)]
        if ords != list(range(len(ords))) or not ords:
            raise PackError(f"passage {slug!r}: sentence order is not 0..n-1")
        paras = sorted({r[0] for r in q("SELECT para_no FROM sentence WHERE passage_id=?", pid)})
        if paras != list(range(len(paras))):
            raise PackError(f"passage {slug!r}: paragraph numbers are not contiguous")
        for sord, surface, text in q("SELECT v.sentence_ord,v.surface,s.text FROM passage_vocab v JOIN sentence s "
                                     "ON s.passage_id=v.passage_id AND s.ord=v.sentence_ord WHERE v.passage_id=?", pid):
            if surface not in text:
                raise PackError(f"passage {slug!r}: vocabulary surface {surface!r} is not in sentence {sord}")
        for qord, kind, prompt in q("SELECT ord,kind,prompt FROM question WHERE passage_id=? ORDER BY ord", pid):
            ch = q("SELECT is_correct FROM choice WHERE passage_id=? AND q_ord=?", pid, qord)
            ok = sum(c[0] for c in ch)
            w = f"passage {slug!r} question {qord}"
            if kind == "cloze":
                if CLOZE_BLANK not in prompt or not ch or ok != len(ch):
                    raise PackError(f"{w}: malformed cloze")
            elif ok != 1 or not (2 <= len(ch) <= (2 if kind == "tf" else 6)):
                raise PackError(f"{w}: a {kind} question needs exactly one correct choice among 2-{2 if kind == 'tf' else 6}")
    if q("SELECT 1 FROM passage p WHERE NOT EXISTS(SELECT 1 FROM sentence s WHERE s.passage_id=p.id)"):
        raise PackError("a passage has no sentences")
    count = lambda t: q(f"SELECT COUNT(*) FROM {t}")[0][0]
    return {"fixture": m["fixture"], "redistributable": m["redistributable"],
            "counts": {t: count(t) for t in ("source_release", "topic", "passage", "sentence", "passage_vocab", "question")}}


def _check_refs(con: sqlite3.Connection, dictionary_pack_dir: Path, m: dict) -> dict:
    ddir = Path(dictionary_pack_dir)
    try:
        dm = json.loads((ddir / MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise PackError(f"dictionary manifest unreadable: {e}") from None
    want = m["dictionaryPack"]
    if want["packId"] not in {dm.get("packId"), (dm.get("derivedFrom") or {}).get("packId")}:
        raise PackError(f"dictionary pack {dm.get('packId')!r} is not the one this pack was built for ({want['packId']!r})")
    mv, dv = want["minPackVersion"], str(dm.get("packVersion"))
    if (mv.isdigit() and dv.isdigit() and int(dv) < int(mv)) or (not (mv.isdigit() and dv.isdigit()) and dv != mv):
        raise PackError(f"dictionary pack version {dv!r} is older than required {mv!r}")
    db = ddir / "content.sqlite"
    if not db.is_file():
        raise PackError(f"no content.sqlite in {ddir}")
    dcon = connect_readonly(db)
    try:
        rows = con.execute("SELECT lexeme_ref, sense_ref FROM passage_vocab").fetchall()
        refs = {r[0] for r in rows} | {r[0] for r in con.execute("SELECT lexeme_ref FROM question WHERE lexeme_ref IS NOT NULL")}
        res = L._resolve_refs(dcon, refs)
        unresolved = sorted(r for r, v in res.items() if v is None)
        bad = []
        for lex, sense in rows:
            target = res.get(lex)
            if sense and target:
                row = dcon.execute("SELECT lexeme_id FROM sense WHERE id=?", (sense,)).fetchone()
                if row is None or row[0] != target[1]:
                    bad.append(sense)
    finally:
        dcon.close()
    if unresolved:
        raise PackError(f"{len(unresolved)} lexeme_ref(s) do not resolve in the dictionary pack, e.g. {unresolved[:3]}")
    if bad:
        raise PackError(f"sense refs do not match the dictionary pack: {sorted(set(bad))[:3]}")
    return {"checked": len(refs), "unresolved": []}
