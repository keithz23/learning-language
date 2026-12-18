"""Build and validate content packs. Packs are untrusted input: nothing from a pack is executed."""
import json
import os
import re
import shutil
import stat
import sqlite3
import uuid
from pathlib import Path, PurePosixPath

from etl.sqlite_ro import connect_readonly
from etl.hashing import sha256_file
from etl.load import ReleaseMeta

FORMAT_VERSION = 1
SCHEMA_VERSION = 2
MANIFEST = "manifest.json"
CONTENT = "content.sqlite"
MEDIA_EXTS = {".mp3", ".ogg", ".m4a", ".flac", ".wav"}
REQUIRED_KEYS = ["formatVersion", "schemaVersion", "packId", "packVersion", "locales",
                 "fixture", "sourceReleases", "artifacts"]


class PackError(Exception):
    pass


_SAFE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")


def _is_safe_name(value) -> bool:
    """A single safe path component: no separators, no leading dot (so no `..` or `.tmp-*`), no NUL."""
    return isinstance(value, str) and _SAFE_NAME.fullmatch(value) is not None


def build_pack(store_root: Path, db_path: Path, *, pack_id: str, pack_version: str,
               fixture: bool, locales: list[str], releases: list[ReleaseMeta],
               profile: str | None = None, derived_from: dict | None = None) -> Path:
    for label, value in (("pack_id", pack_id), ("pack_version", pack_version)):
        if not _is_safe_name(value):
            raise PackError(f"unsafe {label}: {value!r}")
    store_root = Path(store_root)
    target = store_root / pack_id / pack_version
    if target.exists() or target.is_symlink():
        raise PackError(f"target pack already exists: {target}")
    tmp = store_root / f".tmp-{uuid.uuid4().hex}"
    made_pack_dir = False
    try:
        tmp.mkdir(parents=True)
        shutil.copyfile(db_path, tmp / CONTENT)
        manifest = {
            "formatVersion": FORMAT_VERSION,
            "schemaVersion": SCHEMA_VERSION,
            "packId": pack_id,
            "packVersion": pack_version,
            "locales": list(locales),
            "fixture": bool(fixture),
            "sourceReleases": [{"slug": r.slug, "version": r.version, "sha256": r.input_sha256}
                               for r in releases],
            "artifacts": [{"path": CONTENT, "sha256": sha256_file(tmp / CONTENT),
                           "bytes": (tmp / CONTENT).stat().st_size}],
        }
        if profile is not None:
            manifest["profile"] = profile
        if derived_from is not None:
            manifest["derivedFrom"] = dict(derived_from)
        (tmp / MANIFEST).write_text(
            json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8")
        validate_pack(tmp)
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


def _load_manifest(pack_dir: Path) -> dict:
    if os.path.islink(pack_dir / MANIFEST):
        raise PackError("manifest.json is a symlink")
    try:
        m = json.loads((pack_dir / MANIFEST).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:  # JSONDecodeError and UnicodeDecodeError are ValueErrors
        raise PackError(f"manifest unreadable: {e}") from None
    if not isinstance(m, dict):
        raise PackError("manifest is not a JSON object")
    for k in REQUIRED_KEYS:
        if k not in m:
            raise PackError(f"manifest missing key: {k}")
    return m


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _check_types(m: dict) -> None:
    if not _is_int(m["formatVersion"]):
        raise PackError("formatVersion must be an integer")
    if not _is_int(m["schemaVersion"]):
        raise PackError("schemaVersion must be an integer")
    for k in ("packId", "packVersion"):
        if not _is_safe_name(m[k]):
            raise PackError(f"{k} must be a safe name ([A-Za-z0-9._-], no leading dot): {m[k]!r}")
    if not isinstance(m["locales"], list) or not all(isinstance(x, str) for x in m["locales"]):
        raise PackError("locales must be a list of strings")
    if not isinstance(m["fixture"], bool):
        raise PackError("fixture must be a boolean")
    sr = m["sourceReleases"]
    if not isinstance(sr, list) or not all(
            isinstance(r, dict) and all(isinstance(r.get(k), str) for k in ("slug", "version", "sha256"))
            for r in sr):
        raise PackError("sourceReleases must be a list of {slug, version, sha256}")
    if "profile" in m:
        if m["profile"] != "device":
            raise PackError(f"unsupported profile: {m['profile']!r}")
        df = m.get("derivedFrom")
        if not (isinstance(df, dict) and set(df) == {"packId", "packVersion", "sha256"} and all(isinstance(df.get(k), str)
                                             for k in ("packId", "packVersion", "sha256"))):
            raise PackError("derivedFrom must be exactly {packId, packVersion, sha256} strings")
        if not re.fullmatch(r"[0-9a-f]{64}", df["sha256"]):
            raise PackError("derivedFrom.sha256 must be 64 lowercase hex characters")
        if not m["packId"].endswith("-device"):
            raise PackError("device pack packId must end with -device")
    elif "derivedFrom" in m:
        raise PackError("derivedFrom is only allowed with profile")
    arts = m["artifacts"]
    if not isinstance(arts, list) or not arts:
        raise PackError("artifacts must be a non-empty list")
    for a in arts:
        if not (isinstance(a, dict) and isinstance(a.get("path"), str)
                and isinstance(a.get("sha256"), str) and _is_int(a.get("bytes"))):
            raise PackError("each artifact must be {path: str, sha256: str, bytes: int}")


def _safe_artifact_path(pack_dir: Path, rel: str) -> Path:
    if not rel or "\\" in rel or "\x00" in rel:
        raise PackError(f"unsafe artifact path: {rel!r}")
    if rel.startswith("/") or (len(rel) > 1 and rel[1] == ":"):
        raise PackError(f"unsafe artifact path (absolute): {rel!r}")
    parts = rel.split("/")
    if any(part in ("..", "", ".") for part in parts):
        raise PackError(f"unsafe artifact path (parent/empty component): {rel!r}")
    cur = pack_dir
    for part in parts:
        cur = cur / part
        if os.path.islink(cur):
            raise PackError(f"artifact path contains a symlink: {rel!r}")
    if not cur.resolve().is_relative_to(pack_dir.resolve()):
        raise PackError(f"artifact path escapes pack directory: {rel!r}")
    return cur


def _check_extension(rel: str) -> None:
    p = PurePosixPath(rel)
    ext = p.suffix.lower()
    if ext == ".sqlite":
        return
    if len(p.parts) > 1 and p.parts[0] == "media" and ext in MEDIA_EXTS:
        return
    raise PackError(f"artifact extension not allowed: {rel!r}")


def validate_pack(pack_dir: Path, *, max_bytes: int = 512 * 1024 * 1024) -> dict:
    pack_dir = Path(pack_dir)
    m = _load_manifest(pack_dir)
    _check_types(m)
    if m["formatVersion"] != FORMAT_VERSION:
        raise PackError(f"unsupported formatVersion: {m['formatVersion']}")
    if m["schemaVersion"] != SCHEMA_VERSION:
        raise PackError(f"unsupported schemaVersion: {m['schemaVersion']}")
    seen_paths = set()
    for a in m["artifacts"]:
        if a["path"] in seen_paths:
            raise PackError(f"duplicate artifact path in manifest: {a['path']!r}")
        seen_paths.add(a["path"])
    resolved = {}
    for a in m["artifacts"]:
        rel = a["path"]
        path = _safe_artifact_path(pack_dir, rel)
        _check_extension(rel)
        try:
            st = os.lstat(path)
        except OSError as e:
            raise PackError(f"artifact missing or unreadable: {rel!r}: {e.strerror}") from None
        if not os.path.isfile(path):
            raise PackError(f"artifact is not a regular file: {rel!r}")
        if st.st_size > max_bytes or a["bytes"] > max_bytes:
            raise PackError(f"artifact exceeds max bytes ({max_bytes}): {rel!r}")
        if st.st_size != a["bytes"]:
            raise PackError(f"artifact size mismatch: {rel!r} declared {a['bytes']} actual {st.st_size}")
        if sha256_file(path) != a["sha256"]:
            raise PackError(f"artifact sha256 mismatch: {rel!r}")
        resolved[rel] = path
    _check_pack_contents(pack_dir, set(resolved))
    if CONTENT not in resolved:
        raise PackError(f"manifest has no {CONTENT} artifact")
    _check_db(resolved[CONTENT], m)
    return m


def _check_pack_contents(pack_dir: Path, listed: set) -> None:
    """Only manifest.json and the listed artifacts (plus the directories leading to them) may exist.
    No symlinks anywhere, no special files, no hidden/other files (lstat, never followed)."""
    dirs_ok = {""}
    for rel in listed:
        parts = rel.split("/")
        for i in range(1, len(parts)):
            dirs_ok.add("/".join(parts[:i]))
    stack = [""]
    while stack:
        here = stack.pop()
        base = pack_dir / here if here else pack_dir
        for entry in sorted(os.scandir(base), key=lambda e: e.name):
            rel = f"{here}/{entry.name}" if here else entry.name
            st = entry.stat(follow_symlinks=False)
            if stat.S_ISLNK(st.st_mode):
                raise PackError(f"pack contains a symlink: {rel!r}")
            if stat.S_ISDIR(st.st_mode):
                if rel not in dirs_ok:
                    raise PackError(f"unlisted directory in pack: {rel!r}")
                stack.append(rel)
            elif stat.S_ISREG(st.st_mode):
                if rel != MANIFEST and rel not in listed:
                    raise PackError(f"unlisted file in pack: {rel!r}")
            else:
                raise PackError(f"special file in pack: {rel!r}")


def _check_db(path: Path, m: dict) -> None:
    try:
        con = connect_readonly(path)
    except sqlite3.Error as e:
        raise PackError(f"cannot open database read-only: {e}") from None
    try:
        try:
            ic = con.execute("PRAGMA integrity_check").fetchall()
            if ic != [("ok",)]:
                raise PackError(f"integrity_check failed: {ic[:3]}")
            fk = con.execute("PRAGMA foreign_key_check").fetchall()
            if fk:
                raise PackError(f"foreign_key_check failed: {len(fk)} violation(s)")
            meta = dict(con.execute("SELECT key, value FROM schema_meta").fetchall())
            if "profile" in m:
                _check_device_db(con, meta)
        except sqlite3.Error as e:
            raise PackError(f"database check failed: {e}") from None
    finally:
        con.close()
    if meta.get("schema_version") != str(m["schemaVersion"]):
        raise PackError("schema_meta.schema_version disagrees with manifest schemaVersion")
    if meta.get("pack_id") != m["packId"]:
        raise PackError("schema_meta.pack_id disagrees with manifest packId")
    if meta.get("pack_version") != m["packVersion"]:
        raise PackError("schema_meta.pack_version disagrees with manifest packVersion")
    if meta.get("fixture") != ("true" if m["fixture"] else "false"):
        raise PackError("schema_meta.fixture disagrees with manifest fixture flag")
    if "profile" not in m:
        if "profile" in meta:
            raise PackError("schema_meta has a profile but the manifest has none")
        return
    if meta.get("profile") != m["profile"]:
        raise PackError("schema_meta.profile disagrees with manifest profile")
    df = m["derivedFrom"]
    for key, field in (("derived_from_pack_id", "packId"), ("derived_from_pack_version", "packVersion"),
                       ("derived_from_sha256", "sha256")):
        if meta.get(key) != df[field]:
            raise PackError(f"schema_meta.{key} disagrees with manifest derivedFrom.{field}")


def _check_device_db(con, meta) -> None:
    from etl.device import (EXPECTED_META_KEYS, _norm_sql, expected_device_autoindex_counts,
                            expected_device_index_names,
                            expected_device_schema)
    exp = expected_device_schema()
    types = {}
    for typ, name in con.execute("SELECT type, name FROM sqlite_master"):
        types.setdefault(typ, set()).add(name)
    if types.get("view"):
        raise PackError(f"device pack must not contain views: {sorted(types['view'])}")
    if types.get("trigger"):
        raise PackError(f"device pack must not contain triggers: {sorted(types['trigger'])}")
    tables = {n for n in types.get("table", set()) if not n.startswith("sqlite_")}
    if tables != set(exp["tables"]):
        raise PackError(f"device table set mismatch: missing {sorted(set(exp['tables']) - tables)}, "
                        f"unexpected {sorted(tables - set(exp['tables']))}")
    for t, info in exp["tables"].items():
        if con.execute(f'PRAGMA table_info("{t}")').fetchall() != info:
            raise PackError(f"device table_info mismatch for table {t}")
    got = {n: (t, _norm_sql(q)) for n, t, q in con.execute(
        "SELECT name, tbl_name, sql FROM sqlite_master "
        "WHERE type='index' AND name NOT LIKE 'sqlite_autoindex_%'")}
    want = expected_device_index_names()
    if set(got) != want:
        raise PackError(f"device index set mismatch: missing {sorted(want - set(got))}, "
                        f"unexpected {sorted(set(got) - want)}")
    for n, spec in exp["indexes"].items():
        if got[n] != spec:
            raise PackError(f"device index {n} definition differs from the expected one")
    if set(meta) != EXPECTED_META_KEYS:
        raise PackError(f"device schema_meta keys mismatch: missing {sorted(EXPECTED_META_KEYS - set(meta))}, "
                        f"unexpected {sorted(set(meta) - EXPECTED_META_KEYS)}")
    counts = {}
    for (t,) in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
        counts[t] = sum(1 for r in con.execute(f'PRAGMA index_list("{t}")')
                        if r[1].startswith("sqlite_autoindex_"))
    if counts != expected_device_autoindex_counts():
        raise PackError("device unique-constraint set mismatch (autoindex counts differ)")
    for col in ("original_text", "raw_metadata_json"):
        n = con.execute(f"SELECT count(*) FROM source_record WHERE {col} IS NOT NULL").fetchone()[0]
        if n:
            raise PackError(f"device pack has {n} non-NULL source_record.{col}")


CURRENT = "current.json"


def _check_rel(rel, label: str) -> tuple[str, str]:
    if not isinstance(rel, str):
        raise PackError(f"{label} must be a string")
    parts = rel.split("/")
    if len(parts) != 2 or not all(_is_safe_name(p) for p in parts):
        raise PackError(f"unsafe {label}: {rel!r}")
    return parts[0], parts[1]


def _read_current(store_root: Path) -> dict | None:
    path = Path(store_root) / CURRENT
    if not os.path.lexists(path):
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise PackError(f"current.json unreadable: {e}") from None
    if not isinstance(data, dict) or "active" not in data:
        raise PackError("current.json must be an object with 'active'")
    _check_rel(data["active"], "active")
    if data.get("previous") is not None:
        _check_rel(data["previous"], "previous")
    return {"active": data["active"], "previous": data.get("previous")}


def _pack_path(store_root: Path, rel: str) -> Path:
    """Resolve `rel` under the store, rejecting symlinks, non-dirs and escapes."""
    pid, ver = _check_rel(rel, "pack reference")
    store_root = Path(store_root)
    path = store_root / pid / ver
    for p in (store_root / pid, path):
        if os.path.islink(p):
            raise PackError(f"pack path contains a symlink: {rel!r}")
    if not path.is_dir():
        raise PackError(f"pack directory missing: {rel!r}")
    if not path.resolve().is_relative_to(store_root.resolve()):
        raise PackError(f"pack path escapes store: {rel!r}")
    return path


def _write_current(store_root: Path, active: str, previous) -> None:
    store_root = Path(store_root)
    tmp = store_root / f".tmp-current-{uuid.uuid4().hex}"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(json.dumps({"active": active, "previous": previous}, sort_keys=True, indent=2) + "\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, store_root / CURRENT)
    finally:
        if os.path.lexists(tmp):
            os.unlink(tmp)
    try:
        dfd = os.open(store_root, os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    except OSError:
        pass


def current_pack(store_root: Path) -> Path | None:
    cur = _read_current(store_root)
    if cur is None:
        return None
    return _pack_path(store_root, cur["active"])


def activate_pack(store_root: Path, pack_dir: Path) -> None:
    store_root = Path(store_root)
    pack_dir = Path(pack_dir)
    if os.path.islink(pack_dir) or not pack_dir.is_dir():
        raise PackError(f"pack dir must be a real directory: {pack_dir}")
    cur = _read_current(store_root)  # corrupt current.json -> PackError before anything changes
    m = validate_pack(pack_dir)
    rel = f"{m['packId']}/{m['packVersion']}"
    for entry in store_root.glob(".staging-*"):  # leftovers from a crashed activation
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry, ignore_errors=True)
        else:
            try:
                entry.unlink()
            except OSError:
                pass
    staging = store_root / f".staging-{uuid.uuid4().hex}"
    try:
        shutil.copytree(pack_dir, staging, symlinks=True)
        validate_pack(staging)
        target = store_root / m["packId"] / m["packVersion"]
        if os.path.lexists(target):
            target = _pack_path(store_root, rel)
            installed = validate_pack(target)  # existing copy is reused, never modified
            if installed != m:
                diff = sorted(k for k in set(installed) | set(m) if installed.get(k) != m.get(k))
                raise PackError(f"pack {rel} is already installed with different content "
                                f"(manifest differs in: {', '.join(diff)}); bump packVersion instead")
        else:
            parent = store_root / m["packId"]
            if os.path.islink(parent):
                raise PackError(f"pack id directory is a symlink: {parent}")
            parent.mkdir(exist_ok=True)
            os.rename(staging, target)
        old_active = cur["active"] if cur else None
        if old_active == rel:
            previous = cur["previous"]
        else:
            previous = old_active
        _write_current(store_root, rel, previous)
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def rollback(store_root: Path) -> None:
    store_root = Path(store_root)
    cur = _read_current(store_root)
    if cur is None or cur["previous"] is None:
        raise PackError("no previous pack to roll back to")
    prev_dir = _pack_path(store_root, cur["previous"])
    m = validate_pack(prev_dir)
    if f"{m['packId']}/{m['packVersion']}" != cur["previous"]:
        raise PackError("previous pack manifest does not match its location")
    _write_current(store_root, cur["previous"], cur["active"])
