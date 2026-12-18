"""Device profile: derive a slimmer content DB (same tables/columns/ids) from a full pack DB.

The device DDL is generated from data/schema/content.sql by removing an explicit allow-list of
build-only UNIQUE clauses and appending explicit narrow lookup indexes.

Provenance caveat: `derivedFrom.packId/sha256` (manifest and schema_meta) are a provenance CLAIM.
validate_pack checks only their shape and manifest<->schema_meta equality; they cannot be verified from
a device pack alone. Likewise the `fixture` flag can only be inherited at derive time, it cannot be
cross-checked on a standalone device pack.

Errors raised by derive_db: FileNotFoundError (full_db missing), FileExistsError (out_db exists),
ValueError (DDL clause not exactly once, copy-table list mismatch, foreign_key_check or
integrity_check failure). On any failure out_db and its side files are removed.
"""
import hashlib
import shutil
import sqlite3
import tempfile
from pathlib import Path

from etl.load import ReleaseMeta
from etl.pack import CONTENT, PackError, build_pack, validate_pack
from etl.schema import CONTENT_SQL

REMOVED_UNIQUE = [
    ("form", "UNIQUE(lexeme_id,text,script,locale,kind,source_record_id)"),
    ("sense", "UNIQUE(source_record_id,source_sense_key)"),
    ("gloss", "UNIQUE(sense_id,language,text,source_record_id)"),
    ("pronunciation", "UNIQUE(lexeme_id,type,value,source_record_id)"),
    ("level_assignment", "UNIQUE(lexeme_id,scale,level_label,source_record_id)"),
    ("source_record", "UNIQUE(release_id,source_key)"),
    ("sentence_translation", "UNIQUE(sentence_id,locale,source_record_id)"),
]
ADDED_INDEXES = [
    ("form_by_lexeme", "CREATE INDEX form_by_lexeme ON form(lexeme_id);"),
    ("sense_by_lexeme", "CREATE INDEX sense_by_lexeme ON sense(lexeme_id);"),
    ("gloss_by_sense", "CREATE INDEX gloss_by_sense ON gloss(sense_id);"),
    ("pronunciation_by_lexeme", "CREATE INDEX pronunciation_by_lexeme ON pronunciation(lexeme_id);"),
    ("level_by_lexeme", "CREATE INDEX level_by_lexeme ON level_assignment(lexeme_id);"),
    ("pronunciation_by_value", "CREATE INDEX pronunciation_by_value ON pronunciation(type,value);"),
]
AUDIT_COLUMNS = {("source_record", "original_text"), ("source_record", "raw_metadata_json")}

# Copy order tables (parents first) and the ORDER BY used for each (child rows clustered by parent).
_COPY_ORDER = {
    "source_release": "id", "source_record": "id", "lexeme": "id",
    "form": "lexeme_id,id", "sense": "lexeme_id,id", "gloss": "sense_id,id",
    "pronunciation": "lexeme_id,id", "level_assignment": "lexeme_id,id",
    "sentence": "id", "sentence_translation": "id", "sentence_lexeme": "sentence_id,lexeme_id",
    "audio": "id", "grammar_point": "id", "content_redirect": "old_id",
}
AUTO_UNIQUE_TABLES = {"source_release", "lexeme"}  # UNIQUE clauses kept beyond the PRIMARY KEY
NEW_META_KEYS = ("profile", "derived_from_pack_id", "derived_from_pack_version", "derived_from_sha256")


def expected_device_index_names() -> set:
    """Names of the explicit (non-autoindex) indexes a device content DB must have, exactly."""
    return {"lexeme_lookup", "form_lookup"} | {name for name, _ in ADDED_INDEXES}


def expected_device_autoindex_counts() -> dict:
    """Per table: number of sqlite_autoindex_* indexes (PRIMARY KEY, plus kept UNIQUE clauses)."""
    tables = set(_COPY_ORDER) | {"schema_meta"}
    return {t: (2 if t in AUTO_UNIQUE_TABLES else 1) for t in tables}


EXPECTED_META_KEYS = frozenset({"schema_version", "pack_id", "pack_version", "fixture", "profile",
                                "derived_from_pack_id", "derived_from_pack_version",
                                "derived_from_sha256"})


def _norm_sql(sql) -> str:
    return " ".join((sql or "").split())


def expected_device_schema() -> dict:
    """The device schema as built from the generated device DDL in a scratch in-memory DB:
    {"tables": {name: table_info rows}, "indexes": {name: (tbl_name, normalised CREATE INDEX sql)}}.
    Index definitions are compared via whitespace-normalised sqlite_master.sql (so table, columns,
    partial WHERE and uniqueness all must match)."""
    con = sqlite3.connect(":memory:")
    try:
        con.executescript(device_ddl())
        names = [r[0] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        tables = {t: con.execute(f'PRAGMA table_info("{t}")').fetchall() for t in names}
        indexes = {n: (t, _norm_sql(q)) for n, t, q in con.execute(
            "SELECT name, tbl_name, sql FROM sqlite_master "
            "WHERE type='index' AND name NOT LIKE 'sqlite_autoindex_%'")}
        return {"tables": tables, "indexes": indexes}
    finally:
        con.close()


def _read_content_sql() -> str:
    return Path(CONTENT_SQL).read_text(encoding="utf-8")


def device_ddl() -> str:
    sql = _read_content_sql()
    for table, clause in REMOVED_UNIQUE:
        pattern = f",\n  {clause}\n);"
        if sql.count(clause) != 1 or sql.count(pattern) != 1:
            raise ValueError(f"content.sql: UNIQUE clause for {table} must occur exactly once "
                             f"(found {sql.count(clause)} clause, {sql.count(pattern)} table-final): {clause}")
        sql = sql.replace(pattern, "\n);")
    # appended before the closing COMMIT so the indexes are created in the same transaction
    tail = "COMMIT;"
    if not sql.rstrip().endswith(tail):
        raise ValueError("content.sql: expected trailing COMMIT;")
    body = sql.rstrip()[: -len(tail)]
    return body + "\n".join(create for _, create in ADDED_INDEXES) + "\n" + tail + "\n"


def table_digest(con, table, exclude=()) -> str:
    cols = [r[1] for r in con.execute(f"PRAGMA table_info({table})") if r[1] not in exclude]
    cl = ",".join(f'"{c}"' for c in cols)
    h = hashlib.sha256()
    h.update(repr(cols).encode())
    for row in con.execute(f'SELECT {cl} FROM "{table}" ORDER BY {cl}'):
        h.update(repr(row).encode("utf-8", "surrogatepass"))
        h.update(b"\n")
    return h.hexdigest()


def _check_copy_tables(con) -> None:
    actual = {r[0] for r in con.execute(
        "SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")} - {"schema_meta"}
    expected = set(_COPY_ORDER)
    if actual != expected:
        raise ValueError(f"copy table list mismatch: missing from _COPY_ORDER={sorted(actual - expected)}, "
                         f"unknown in _COPY_ORDER={sorted(expected - actual)}")


def _full_uri(full_db: Path) -> str:
    return Path(full_db).resolve().as_uri() + "?mode=ro"


def _fk_check(con):
    return con.execute("PRAGMA main.foreign_key_check").fetchall()


def _integrity_check(con):
    return con.execute("PRAGMA main.integrity_check").fetchall()


def _copy_tables(con) -> None:
    _check_copy_tables(con)
    for table, order in _COPY_ORDER.items():
        cols = [r[1] for r in con.execute(f"PRAGMA main.table_info({table})")]
        sel = ",".join("NULL" if (table, c) in AUDIT_COLUMNS else f'"{c}"' for c in cols)
        con.execute(f'INSERT INTO main."{table}"({",".join(chr(34) + c + chr(34) for c in cols)}) '
                    f'SELECT {sel} FROM full."{table}" ORDER BY {order}')


def _write_meta(con, pack_id, derived_from) -> None:
    rows = dict(con.execute("SELECT key,value FROM full.schema_meta"))
    rows["pack_id"] = pack_id
    rows.update(profile="device",
                derived_from_pack_id=derived_from["packId"],
                derived_from_pack_version=derived_from["packVersion"],
                derived_from_sha256=derived_from["sha256"])
    con.execute("DELETE FROM main.schema_meta")
    con.executemany("INSERT INTO main.schema_meta(key,value) VALUES(?,?)", sorted(rows.items()))


def derive_db(full_db: Path, out_db: Path, *, pack_id: str, derived_from: dict) -> None:
    full_db, out_db = Path(full_db), Path(out_db)
    if not full_db.is_file():
        raise FileNotFoundError(f"full pack database not found: {full_db}")
    if out_db.exists():
        raise FileExistsError(f"refusing to overwrite existing {out_db}")
    ddl = device_ddl()
    out_uri = out_db.resolve().as_uri() + "?mode=rwc"
    full_uri = _full_uri(full_db)
    con = sqlite3.connect(out_uri, uri=True)
    try:
        con.executescript(ddl)
        con.execute("PRAGMA foreign_keys=OFF")
        con.execute("ATTACH DATABASE ? AS full", (full_uri,))
        with con:
            con.execute("DELETE FROM main.schema_meta")
            _copy_tables(con)
            _write_meta(con, pack_id, derived_from)
        con.execute("ANALYZE main")
        # STAT4 builds create sqlite_stat4 (sampled real key values; machine-dependent pack contents and
        # slower fresh-connection loads). Keep sqlite_stat1 only; no-op where ANALYZE made no stat4.
        con.execute("DROP TABLE IF EXISTS main.sqlite_stat4")
        con.commit()
        con.execute("DETACH DATABASE full")
        # compaction: last step that changes the file (frees the stat4 pages, deterministic bytes);
        # preserves rowid order, so the by-parent clustering of the copy survives. Not in a transaction.
        con.execute("VACUUM main")
        fk = _fk_check(con)
        if fk:
            raise ValueError(f"foreign_key_check failed: {fk[:5]}")
        ic = _integrity_check(con)
        if ic != [("ok",)]:
            raise ValueError(f"integrity_check failed: {ic[:5]}")
    except BaseException:
        con.close()
        for suffix in ("", "-journal", "-wal", "-shm"):
            Path(str(out_db) + suffix).unlink(missing_ok=True)
        raise
    con.close()


def derive_device_pack(full_pack_dir: Path, store_root: Path) -> Path:
    """Derive and build the device pack of a verified full pack into `store_root`.

    The full pack is validated first (a tampered pack, or one that is already a device pack, is refused
    before any work). The device DB is derived into a temp dir outside the store, which is always removed.
    The derivedFrom sha256 is the full pack's content.sqlite sha256 (its manifest artifact hash).
    """
    full_pack_dir, store_root = Path(full_pack_dir), Path(store_root)
    m = validate_pack(full_pack_dir)
    if store_root.exists() and not store_root.is_dir():
        raise PackError(f"store is not a directory: {store_root}")
    full_real = full_pack_dir.resolve()
    if store_root.resolve().is_relative_to(full_real):
        raise PackError(f"refusing store {store_root}: it is the source pack or inside it")
    if "profile" in m:
        raise PackError(f"{full_pack_dir} is already a device pack (profile={m['profile']!r}); "
                        "derive from a full pack")
    artifact = next(a for a in m["artifacts"] if a["path"] == CONTENT)
    pack_id = f"{m['packId']}-device"
    target = store_root / pack_id / m["packVersion"]
    if target.resolve().is_relative_to(full_real):
        raise PackError(f"refusing target {target}: it resolves inside the source pack")
    if target.exists() or target.is_symlink():
        raise PackError(f"target pack already exists: {target}")
    derived_from = {"packId": m["packId"], "packVersion": m["packVersion"], "sha256": artifact["sha256"]}
    releases = [ReleaseMeta(slug=r["slug"], version=r["version"], url=None, license="", attribution="",
                            input_sha256=r["sha256"], retrieved_at="") for r in m["sourceReleases"]]
    tmpdir = Path(tempfile.mkdtemp(prefix="etl-device-"))
    try:
        tmp_db = tmpdir / CONTENT
        try:
            derive_db(full_pack_dir / CONTENT, tmp_db, pack_id=pack_id, derived_from=derived_from)
        except (OSError, ValueError, sqlite3.Error) as e:
            raise PackError(f"device derivation failed: {e}") from None
        try:
            return build_pack(store_root, tmp_db, pack_id=pack_id, pack_version=m["packVersion"],
                              fixture=m["fixture"], locales=m["locales"], releases=releases,
                              profile="device", derived_from=derived_from)
        except (OSError, sqlite3.Error) as e:
            raise PackError(f"device pack build failed: {e}") from None
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
