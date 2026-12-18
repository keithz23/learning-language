"""Read-only SQLite connections that are safe for paths containing URI-special characters."""
import sqlite3
from pathlib import Path


def connect_readonly(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
