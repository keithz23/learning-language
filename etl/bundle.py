"""One .zip with several content packs, for import in a single step (app/src/lib/packBundle.ts).

Every pack is checked against its manifest (size and SHA-256) before it goes in. Unreviewed (fixture) or non-redistributable packs need --preview, so a
file meant for other people cannot contain drafts by accident. The same input gives the same bytes.
"""
from __future__ import annotations

import json
import os
import zipfile
from pathlib import Path

from etl.hashing import sha256_file

KINDS = ("reading", "grammar", "curriculum", "audio")  # packs that others refer to come first


def build_bundle(packs: list[Path], out: Path, *, preview: bool) -> dict:
    items, seen = [], set()
    for d in packs:
        try:
            m = json.loads((d / "manifest.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise ValueError(f"{d}: manifest.json cannot be read ({e})") from e
        kind = m.get("packKind")
        if kind not in KINDS:
            raise ValueError(f"{d}: only reading, grammar, curriculum and audio packs can be bundled")
        arts = m.get("artifacts")
        if not isinstance(arts, list) or [a.get("path") for a in arts] != [f"{kind}.sqlite"]:
            raise ValueError(f"{d}: expected exactly {kind}.sqlite in the manifest")
        db = d / f"{kind}.sqlite"
        if not db.is_file() or db.stat().st_size != arts[0]["bytes"] or sha256_file(db) != arts[0]["sha256"]:
            raise ValueError(f"{d}: {db.name} does not match its manifest")
        if not preview and (m.get("fixture") is not False or m.get("redistributable") is not True):
            raise ValueError(f"{d}: unreviewed or not redistributable; use --preview for a private test bundle")
        name = (kind, m["packId"], m["packVersion"])
        if name in seen:
            raise ValueError(f"{d}: {' '.join(name)} is listed twice")
        seen.add(name)
        items.append((KINDS.index(kind), kind, m["packId"], d))
    if not items:
        raise ValueError("no packs given")
    items.sort(key=lambda x: x[:3])
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".tmp")
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for i, (_, kind, pack_id, d) in enumerate(items, 1):
                for f in ("manifest.json", f"{kind}.sqlite"):
                    info = zipfile.ZipInfo(f"{i}-{kind}-{pack_id}/{f}", (2020, 1, 1, 0, 0, 0))
                    info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
                    z.writestr(info, (d / f).read_bytes())
        os.replace(tmp, out)
    finally:
        tmp.unlink(missing_ok=True)
    return {"out": str(out), "packs": [f"{k} {p}" for _, k, p, _ in items], "bytes": out.stat().st_size, "sha256": sha256_file(out), "preview": preview}
