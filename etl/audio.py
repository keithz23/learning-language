"""Phase 9 slice F: audio packs (audio.sqlite) and audio review drafts.

Audio is a separate pack kind from reading.sqlite (v1 stays untouched; see docs/AUDIO_PACKS.md for the compatibility notes). A clip belongs
to a reading passage (by stable id) and optionally to one sentence of it. Provenance is mandatory. Rules enforced by both the builder and
the validator (packs are untrusted input):
  * production pack (fixture=false): every clip review 'approved' by a named person with a date, origin 'recorded', license present,
    and, if the pack claims redistributable, every clip redistributable. Machine-generated (tts-generated) or unreviewed audio is refused.
  * preview pack (fixture=true): may hold tts-generated, unreviewed ('preview') clips for a labelled sideload onto a test device. It is a
    fixture, so the app's bundling gate refuses it.
  * locales are en-US, en-GB, zh-TW only. zh-CN is never accepted as a stand-in for zh-TW.
Draft review files: curriculum/audio/<lang>/<slug>.json with facets 'audio' (does it match the text and is it clear) and 'license'.
"""
import datetime
import json
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import uuid
from pathlib import Path

from etl import learning as L
from etl.hashing import sha256_file
from etl.identity import stable_id
from etl.pack import PackError, _is_int, _is_safe_name
from etl.sqlite_ro import connect_readonly

FORMAT_VERSION = 1
SCHEMA_VERSION = "1"
KIND = "audio"
MANIFEST = "manifest.json"
DB_NAME = "audio.sqlite"
AUDIO_SQL = L.ROOT / "data" / "schema" / "audio.sql"
META_KEYS = {"schema_version", "pack_id", "pack_version", "fixture", "redistributable"}
MAX_DB_BYTES = 256 * 1024 * 1024
LOCALES = {"en": ("en-US", "en-GB"), "zh": ("zh-TW",)}
FORMATS = ("m4a", "mp3", "ogg", "wav")
ORIGINS = ("recorded", "tts-generated")
FACETS = ("audio", "license")
STATUSES = ("pending", "approved", "rejected", "needs-correction")
_SLUG = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_NAME = re.compile(r"[A-Za-z0-9 ._@-]{1,40}")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_LOCK = threading.Lock()


class AudioError(Exception):
    pass


def passage_ref(slug: str) -> str:
    return stable_id("reading-passage", slug)


def sniff(fmt: str, data: bytes) -> bool:
    """Cheap container check so a file cannot be mislabelled (a hash proves integrity, not type)."""
    if fmt == "wav":
        return data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    if fmt == "m4a":
        return data[4:8] == b"ftyp"
    if fmt == "ogg":
        return data[:4] == b"OggS"
    if fmt == "mp3":
        return data[:3] == b"ID3" or (len(data) > 1 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0)
    return False


def create_audio_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool, redistributable: bool) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(AUDIO_SQL.read_text(encoding="utf-8"))
        conn.execute("PRAGMA foreign_keys=ON")
        with conn:
            conn.executemany("INSERT INTO au_meta(key,value) VALUES(?,?)", [
                ("schema_version", SCHEMA_VERSION), ("pack_id", pack_id), ("pack_version", pack_version),
                ("fixture", L._bool(fixture)), ("redistributable", L._bool(redistributable))])
    except Exception:
        conn.close()
        raise
    return conn


def _clip_rules(c: dict, where: str, fixture: bool, redistributable: bool) -> None:
    if c["review_status"] == "preview" and not fixture:
        raise PackError(f"{where}: unreviewed audio is refused in a production pack")
    if c["review_status"] == "approved" and not (c["reviewed_by"] and _DATE.fullmatch(c["reviewed_on"] or "")):
        raise PackError(f"{where}: approved audio needs a reviewer name and date")
    if c["origin"] == "tts-generated" and not fixture:
        raise PackError(f"{where}: machine-generated audio is refused in a production pack")
    if redistributable and not c["redistributable"]:
        raise PackError(f"{where}: redistributable pack holds a clip that is not redistributable")
    if c["locale"] not in sum(LOCALES.values(), ()):
        raise PackError(f"{where}: locale {c['locale']!r} is not supported (en-US, en-GB, zh-TW; zh-CN is never a substitute)")


def write_spec(con: sqlite3.Connection, spec: dict, base: Path) -> int:
    fixture, redist = bool(spec.get("fixture", False)), bool(spec.get("redistributable", False))
    n = 0
    for i, c in enumerate(spec.get("clips", [])):
        where = f"clips[{i}]"
        f = (base / c["file"]).resolve()
        if base.resolve() not in f.parents or not f.is_file():
            raise PackError(f"{where}: file missing or outside the spec folder: {c.get('file')!r}")
        data = f.read_bytes()
        if not sniff(c["format"], data):
            raise PackError(f"{where}: file content is not {c['format']}")
        rv = c.get("review") or {}
        row = {"id": stable_id("audio-clip", c["passageRef"], str(c.get("sentenceOrd")), c["locale"]), "passage_ref": c["passageRef"],
               "sentence_ord": c.get("sentenceOrd"), "locale": c["locale"], "format": c["format"], "duration_ms": c["durationMs"],
               "start_ms": c.get("startMs"), "end_ms": c.get("endMs"), "sha256": __import__("hashlib").sha256(data).hexdigest(), "bytes": len(data), "data": data,
               "origin": c["origin"], "speaker": c.get("speaker"), "voice": c.get("voice"), "engine": c.get("engine"), "source": c["source"],
               "license": c["license"], "attribution": c["attribution"], "redistributable": 1 if c.get("redistributable") else 0,
               "review_status": rv.get("status", "preview"), "reviewed_by": rv.get("by") or None, "reviewed_on": rv.get("on") or None}
        _clip_rules(row, where, fixture, redist)
        try:
            con.execute(f"INSERT INTO audio_clip({','.join(row)}) VALUES({','.join('?' * len(row))})", list(row.values()))
        except sqlite3.IntegrityError as e:
            raise PackError(f"{where}: {e}") from None
        n += 1
    return n


def build_audio_pack(store_root: Path, spec: dict, spec_dir: Path, *, reading_pack_dir: Path | None = None) -> Path:
    pack_id, pack_version = spec.get("packId"), spec.get("packVersion")
    for label, value in (("packId", pack_id), ("packVersion", pack_version)):
        if not _is_safe_name(value):
            raise PackError(f"unsafe {label}: {value!r}")
    fixture, redist = bool(spec.get("fixture", False)), bool(spec.get("redistributable", False))
    store_root = Path(store_root)
    target = store_root / pack_id / pack_version
    if target.exists() or target.is_symlink():
        raise PackError(f"target pack already exists: {target}")
    tmp = store_root / f".tmp-{uuid.uuid4().hex}"
    made_pack_dir = False
    try:
        tmp.mkdir(parents=True)
        db = tmp / DB_NAME
        con = create_audio_db(db, pack_id=pack_id, pack_version=pack_version, fixture=fixture, redistributable=redist)
        try:
            with con:
                n = write_spec(con, spec, Path(spec_dir))
            if n == 0:
                raise PackError("an audio pack needs at least one clip")
            locales = sorted({r[0] for r in con.execute("SELECT DISTINCT locale FROM audio_clip")})
        finally:
            con.close()
        rp = spec.get("readingPack")
        manifest = {"formatVersion": FORMAT_VERSION, "packKind": KIND, "schemaVersion": int(SCHEMA_VERSION), "packId": pack_id, "packVersion": pack_version,
                    "locales": locales, "fixture": fixture, "redistributable": redist,
                    "readingPack": {"packId": rp["packId"], "minPackVersion": rp["minPackVersion"]},
                    "artifacts": [{"path": DB_NAME, "sha256": sha256_file(db), "bytes": db.stat().st_size}]}
        (tmp / MANIFEST).write_text(json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        validate_audio_pack(tmp, reading_pack_dir)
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


def _reference_schema() -> list:
    ref = sqlite3.connect(":memory:")
    try:
        ref.executescript(AUDIO_SQL.read_text(encoding="utf-8"))
        return sorted(ref.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
    finally:
        ref.close()


def _load_manifest(pack_dir: Path) -> dict:
    f = pack_dir / MANIFEST
    if os.path.islink(f) or not f.is_file() or f.stat().st_size > 65536:
        raise PackError("manifest.json missing, a link, or too large")
    try:
        m = json.loads(f.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        raise PackError(f"manifest.json is not valid JSON: {e}") from None
    if not isinstance(m, dict):
        raise PackError("manifest.json must be an object")
    return m


def _check_manifest(m: dict) -> None:
    for k in ("formatVersion", "packKind", "schemaVersion", "packId", "packVersion", "locales", "fixture", "redistributable", "readingPack", "artifacts"):
        if k not in m:
            raise PackError(f"manifest is missing {k!r}")
    if m["packKind"] != KIND:
        raise PackError(f"not an audio pack: packKind={m['packKind']!r}")
    if not _is_int(m["formatVersion"]) or m["formatVersion"] != FORMAT_VERSION:
        raise PackError(f"unsupported formatVersion: {m['formatVersion']!r}")
    if not _is_int(m["schemaVersion"]) or str(m["schemaVersion"]) != SCHEMA_VERSION:
        raise PackError(f"unsupported schemaVersion: {m['schemaVersion']!r}")
    for k in ("packId", "packVersion"):
        if not _is_safe_name(m[k]):
            raise PackError(f"{k} must be a safe name: {m[k]!r}")
    if not isinstance(m["fixture"], bool) or not isinstance(m["redistributable"], bool):
        raise PackError("fixture and redistributable must be booleans")
    r = m["readingPack"]
    if not (isinstance(r, dict) and isinstance(r.get("packId"), str) and isinstance(r.get("minPackVersion"), str)):
        raise PackError("readingPack must be {packId, minPackVersion}")
    a = m["artifacts"]
    if not (isinstance(a, list) and len(a) == 1 and isinstance(a[0], dict) and a[0].get("path") == DB_NAME
            and isinstance(a[0].get("sha256"), str) and _is_int(a[0].get("bytes"))):
        raise PackError(f"an audio pack has exactly one artifact {{path: {DB_NAME!r}, sha256, bytes}}")


def validate_audio_pack(pack_dir: Path, reading_pack_dir: Path | None = None, *, require_real: bool = False) -> dict:
    pack_dir = Path(pack_dir)
    if not pack_dir.is_dir() or os.path.islink(pack_dir):
        raise PackError(f"not a pack directory: {pack_dir}")
    m = _load_manifest(pack_dir)
    _check_manifest(m)
    if require_real and m["fixture"]:
        raise PackError("fixture pack refused (require_real)")
    path = pack_dir / DB_NAME
    if sorted(p.name for p in pack_dir.iterdir()) != sorted([DB_NAME, MANIFEST]) or os.path.islink(path) or not path.is_file():
        raise PackError("an audio pack directory holds exactly manifest.json and audio.sqlite")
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
            got = sorted(con.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
        except sqlite3.DatabaseError as e:
            raise PackError(f"not a valid SQLite database: {e}") from None
        if got != _reference_schema():
            raise PackError("database schema does not match data/schema/audio.sql")
        meta = dict(con.execute("SELECT key,value FROM au_meta").fetchall())
        expect = {"schema_version": SCHEMA_VERSION, "pack_id": m["packId"], "pack_version": m["packVersion"],
                  "fixture": L._bool(m["fixture"]), "redistributable": L._bool(m["redistributable"])}
        if set(meta) != META_KEYS or meta != expect:
            raise PackError("au_meta does not match the manifest")
        report = _check_clips(con, m)
        if reading_pack_dir is not None:
            report["refs"] = _check_refs(con, Path(reading_pack_dir))
        return report
    finally:
        con.close()


def _check_clips(con: sqlite3.Connection, m: dict) -> dict:
    n = 0
    seen_locales = set()
    cols = "id,passage_ref,sentence_ord,locale,format,duration_ms,start_ms,end_ms,sha256,bytes,data,origin,redistributable,review_status,reviewed_by,reviewed_on"
    for r in con.execute(f"SELECT {cols} FROM audio_clip ORDER BY id"):
        (cid, pref, so, loc, fmt, dur, sm, em, sha, nb, data, origin, redis, status, by, on) = r
        where = f"clip {cid}"
        data = bytes(data)
        if len(data) != nb:
            raise PackError(f"{where}: byte count does not match")
        if __import__("hashlib").sha256(data).hexdigest() != sha:
            raise PackError(f"{where}: sha256 does not match the audio bytes")
        if not sniff(fmt, data):
            raise PackError(f"{where}: content is not {fmt}")
        if em is not None and em > dur:
            raise PackError(f"{where}: end_ms is beyond the duration")
        _clip_rules({"review_status": status, "reviewed_by": by, "reviewed_on": on, "origin": origin, "redistributable": bool(redis), "locale": loc},
                    where, m["fixture"], m["redistributable"])
        seen_locales.add(loc)
        n += 1
    if n == 0:
        raise PackError("an audio pack needs at least one clip")
    if sorted(seen_locales) != sorted(m["locales"]):
        raise PackError("manifest locales do not match the clips")
    return {"clips": n, "locales": sorted(seen_locales), "fixture": m["fixture"]}


def _check_refs(con: sqlite3.Connection, reading_dir: Path) -> dict:
    """Every clip must point at a real passage (and sentence) in the reading pack it was built for."""
    rd = connect_readonly(reading_dir / "reading.sqlite")
    try:
        passages = {r[0] for r in rd.execute("SELECT id FROM passage")}
        sents = {(r[0], r[1]) for r in rd.execute("SELECT passage_id, ord FROM sentence")}
    finally:
        rd.close()
    bad = 0
    for pref, so in con.execute("SELECT passage_ref, sentence_ord FROM audio_clip"):
        if pref not in passages or (so is not None and (pref, so) not in sents):
            bad += 1
    if bad:
        raise PackError(f"{bad} clip(s) refer to a passage or sentence that is not in the reading pack")
    return {"checked": True}


# ---------------------------------------------------------------- review drafts (curriculum/audio/<lang>/<slug>.json)

def _dir(root: Path, lang: str) -> Path:
    if lang not in LOCALES:
        raise AudioError(f"unknown language {lang!r}")
    return Path(root) / "audio" / lang


def list_slugs(root: Path, lang: str) -> list:
    d = _dir(root, lang)
    return sorted(p.stem for p in d.glob("*.json")) if d.exists() else []


def new_reviews() -> dict:
    return {f: {"status": "pending", "by": "", "on": "", "note": ""} for f in FACETS}


def validate_draft(d: dict) -> list:
    p = []
    if not isinstance(d, dict):
        return ["draft must be an object"]
    if not (isinstance(d.get("slug"), str) and _SLUG.fullmatch(d["slug"])):
        p.append("slug must be lowercase words joined by hyphens")
    if d.get("language") not in LOCALES:
        p.append("language must be en or zh")
        return p
    if d.get("locale") not in LOCALES[d["language"]]:
        p.append(f"locale must be one of {LOCALES[d['language']]} (zh-CN is never a substitute for zh-TW)")
    if d.get("origin") not in ORIGINS:
        p.append(f"origin must be one of {ORIGINS}")
    for k in ("license", "attribution", "source"):
        if not (isinstance(d.get(k), str) and d[k].strip()):
            p.append(f"{k} is required")
    rv = d.get("reviews")
    if not (isinstance(rv, dict) and set(rv) == set(FACETS)):
        p.append(f"reviews must have exactly {FACETS}")
    else:
        for f in FACETS:
            r = rv[f]
            if not (isinstance(r, dict) and r.get("status") in STATUSES):
                p.append(f"reviews.{f}.status must be one of {STATUSES}")
            elif r["status"] == "approved" and not (_NAME.fullmatch(r.get("by", "")) and _DATE.fullmatch(r.get("on", ""))):
                p.append(f"reviews.{f}: approved needs a reviewer name and a date")
    clips = d.get("clips")
    if not (isinstance(clips, list) and clips):
        p.append("clips must be a non-empty list")
        return p
    seen = set()
    for i, c in enumerate(clips):
        w = f"clips[{i}]"
        if not isinstance(c, dict):
            p.append(f"{w}: must be an object")
            continue
        so = c.get("sentenceOrd")
        if so is not None and not (_is_int(so) and so >= 0):
            p.append(f"{w}: sentenceOrd must be null (whole passage) or a non-negative integer")
        if so in seen:
            p.append(f"{w}: duplicate sentenceOrd")
        seen.add(so)
        if c.get("format") not in FORMATS:
            p.append(f"{w}: format must be one of {FORMATS}")
        if not (_is_int(c.get("durationMs")) and 0 < c["durationMs"] <= 3600000):
            p.append(f"{w}: durationMs must be a positive integer")
        f = c.get("file")
        if not (isinstance(f, str) and f and not f.startswith("/") and ".." not in Path(f).parts):
            p.append(f"{w}: file must be a relative path inside the draft folder")
        if not (isinstance(c.get("sha256"), str) and len(c["sha256"]) == 64):
            p.append(f"{w}: sha256 is required")
    return p


def load(root: Path, lang: str, slug: str) -> dict:
    p = _dir(root, lang) / f"{slug}.json"
    if not _SLUG.fullmatch(slug) or not p.exists():
        raise AudioError(f"no such audio draft {lang}/{slug}")
    return json.loads(p.read_text(encoding="utf-8"))


def save(root: Path, d: dict) -> None:
    probs = validate_draft(d)
    if probs:
        raise AudioError(f"{d.get('slug')}: {probs[0]}")
    p = _dir(root, d["language"]) / f"{d['slug']}.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=p.parent, prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(d, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
        os.replace(tmp, p)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def overall(d: dict) -> str:
    st = [d["reviews"][f]["status"] for f in FACETS]
    if all(s == "approved" for s in st):
        return "approved"
    if "rejected" in st:
        return "rejected"
    if "needs-correction" in st:
        return "needs-correction"
    return "in-review" if "approved" in st else "pending"


def apply_facet(root: Path, lang: str, slug: str, facet: str, decision: str, reviewer: str, note: str = "", today=None) -> dict:
    if facet not in FACETS:
        raise AudioError(f"facet must be one of {FACETS}")
    if decision not in STATUSES:
        raise AudioError(f"decision must be one of {STATUSES}")
    if decision != "pending" and not _NAME.fullmatch(reviewer or ""):
        raise AudioError("enter your name to record a decision")
    if len(note) > 300 or "\n" in note or "\r" in note:
        raise AudioError("note must be a single line of at most 300 characters")
    with _LOCK:
        d = load(root, lang, slug)
        d["reviews"][facet] = {"status": decision, "by": "" if decision == "pending" else reviewer,
                               "on": "" if decision == "pending" else (today or datetime.date.today()).isoformat(), "note": note}
        save(root, d)
        return d


def verify_files(root: Path, d: dict) -> list:
    """Re-hash every clip file of a draft: the review tool and the builder both refuse a file that changed after review."""
    probs = []
    base = _dir(root, d["language"])
    for i, c in enumerate(d["clips"]):
        f = (base / c["file"]).resolve()
        if base.resolve() not in f.parents or not f.is_file():
            probs.append(f"clips[{i}]: file missing")
        elif sha256_file(f) != c["sha256"]:
            probs.append(f"clips[{i}]: file changed since it was registered (sha256 differs)")
    return probs


def coverage(root: Path) -> dict:
    out = {}
    for lang in LOCALES:
        slugs = list_slugs(root, lang)
        c = {"drafts": len(slugs), "approved": 0, "pending": 0, "other": 0}
        for s in slugs:
            o = overall(load(root, lang, s))
            c["approved" if o == "approved" else "pending" if o == "pending" else "other"] += 1
        out[lang] = c
    return out


def assemble(root: Path, *, pack_id: str, pack_version: str, reading_ref: dict, preview: bool = False, passages: set | None = None) -> tuple:
    """Spec for build_audio_pack from the review drafts. Production: approved drafts of origin 'recorded' only.
    preview=True: every draft, labelled as a fixture (unreviewed and generated audio allowed), for sideloading onto a test device."""
    clips, included, skipped = [], [], []
    for lang in LOCALES:
        for slug in list_slugs(root, lang):
            d = load(root, lang, slug)
            if not preview and (overall(d) != "approved" or d["origin"] != "recorded"):
                skipped.append(f"{lang}/{slug}")
                continue
            if passages is not None and passage_ref(slug) not in passages:
                skipped.append(f"{lang}/{slug} (no such passage in the reading pack)")
                continue
            probs = verify_files(root, d)
            if probs:
                raise AudioError(f"{lang}/{slug}: {probs[0]}")
            base = _dir(root, lang)
            for c in d["clips"]:
                rv = d["reviews"]["audio"]
                clips.append({"passageRef": passage_ref(slug), "sentenceOrd": c.get("sentenceOrd"), "locale": d["locale"], "format": c["format"],
                              "durationMs": c["durationMs"], "startMs": c.get("startMs"), "endMs": c.get("endMs"), "file": str((base / c["file"]).relative_to(Path(root) / "audio")),
                              "origin": d["origin"], "speaker": d.get("speaker"), "voice": d.get("voice"), "engine": d.get("engine"),
                              "source": d["source"], "license": d["license"], "attribution": d["attribution"], "redistributable": bool(d.get("redistributable", False)),
                              "review": {"status": "approved" if overall(d) == "approved" else "preview", "by": rv.get("by", ""), "on": rv.get("on", "")}})
            included.append(f"{lang}/{slug}")
    spec = {"packId": pack_id, "packVersion": pack_version, "fixture": bool(preview), "redistributable": False, "readingPack": reading_ref, "clips": clips}
    return spec, included, skipped
