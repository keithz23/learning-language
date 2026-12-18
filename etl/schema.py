"""Create content/user SQLite databases from data/schema/*.sql (repo-root relative)."""
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT_SQL = ROOT / "data" / "schema" / "content.sql"
USER_SQL = ROOT / "data" / "schema" / "user.sql"
SCHEMA_VERSION = "2"


def _open(path: Path, sql_file: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(sql_file.read_text(encoding="utf-8"))
        conn.execute("PRAGMA foreign_keys=ON")
    except Exception:
        conn.close()
        raise
    return conn


def create_content_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool) -> sqlite3.Connection:
    conn = _open(Path(path), CONTENT_SQL)
    with conn:
        conn.executemany(
            "INSERT OR REPLACE INTO schema_meta(key,value) VALUES(?,?)",
            [
                ("schema_version", SCHEMA_VERSION),
                ("pack_id", pack_id),
                ("pack_version", pack_version),
                ("fixture", "true" if fixture else "false"),
            ],
        )
    return conn


def create_user_db(path: Path) -> sqlite3.Connection:
    return _open(Path(path), USER_SQL)
