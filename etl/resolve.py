"""Resolve a user's stored content_ref against the active content pack (read-only)."""
from dataclasses import dataclass
from pathlib import Path

from etl.sqlite_ro import connect_readonly

MAX_HOPS = 10


@dataclass(frozen=True)
class Resolution:
    status: str  # 'active' | 'redirected' | 'unavailable'
    lexeme_id: str | None


UNAVAILABLE = Resolution("unavailable", None)


def resolve_ref(content_db: Path, content_ref: str) -> Resolution:
    con = connect_readonly(content_db)
    try:
        def exists(i):
            return con.execute("SELECT 1 FROM lexeme WHERE id=?", (i,)).fetchone() is not None

        if exists(content_ref):
            return Resolution("active", content_ref)
        seen = {content_ref}
        cur = content_ref
        for _ in range(MAX_HOPS):
            row = con.execute("SELECT new_id FROM content_redirect WHERE old_id=?", (cur,)).fetchone()
            if row is None:
                return UNAVAILABLE
            cur = row[0]
            if cur in seen:
                return UNAVAILABLE
            seen.add(cur)
            if exists(cur):
                return Resolution("redirected", cur)
        return UNAVAILABLE
    finally:
        con.close()
