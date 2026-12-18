"""Adapter for CEFR-J and Octanove CSV vocabulary profiles."""
import csv
from pathlib import Path

from etl.normalize import clean, map_pos
from etl.records import AdapterResult, Parsed, Quarantined


SCALE_CEFRJ = "CEFR-J"
SCALE_OCTANOVE = "CEFR-J-Octanove"
_DEFAULT_LEVELS = {SCALE_CEFRJ: frozenset({"A1", "A2", "B1", "B2"}),
                   SCALE_OCTANOVE: frozenset({"C1", "C2"})}


def parse_cefrj(path: Path, *, scale: str, expect_header: list, levels=None) -> AdapterResult:
    with open(path, encoding="utf-8-sig", newline="") as fh:
        lines = fh.readlines()
    reader = csv.reader(iter(lines))
    header = next(reader, [])
    if header != list(expect_header):
        raise ValueError(f"header mismatch: expected {list(expect_header)}, actual {header}")
    if levels is None:
        if scale not in _DEFAULT_LEVELS:
            raise ValueError(f"unknown scale {scale!r}: expected one of {sorted(_DEFAULT_LEVELS)}")
        levels = _DEFAULT_LEVELS[scale]
    levels = frozenset(levels)
    rows = []
    prev = reader.line_num
    n = 0
    for row in reader:
        start, prev = prev, reader.line_num
        if not row:  # blank line, not a data row
            continue
        n += 1
        rows.append((n, row, "".join(lines[start:prev]).rstrip("\r\n")))

    res = AdapterResult()
    cols = len(expect_header)
    candidates = []  # (key, Parsed-ish tuple)
    for n, row, raw_line in rows:
        orig = raw_line
        loc = f"row {n}"
        res.counts["input"] += 1
        if len(row) != cols:
            res.quarantine.append(Quarantined(loc, orig, "bad column count"))
            continue
        headword = clean(row[0])
        pos_raw = row[1].strip()
        if not headword:
            res.quarantine.append(Quarantined(loc, orig, "empty headword"))
            continue
        if not pos_raw:
            res.quarantine.append(Quarantined(loc, orig, "empty pos"))
            continue
        if clean(row[2]) not in levels:
            res.quarantine.append(Quarantined(loc, orig, "invalid level"))
            continue
        parts = [clean(p) for p in headword.split("/")]
        parts = [p for p in parts if p]
        meta = {h: row[i] for i, h in enumerate(expect_header) if i not in (0, 2)}
        meta["pos_raw"] = pos_raw
        rec = Parsed(
            source_key=f"{headword}|{pos_raw}",
            locator=loc,
            original_text=orig,
            raw_metadata=meta,
            fields={"lemma": parts[0], "variants": parts[1:], "pos": map_pos(pos_raw),
                    "level": row[2].strip(), "scale": scale},
        )
        candidates.append((rec, clean(row[2])))

    groups = {}
    for rec, sig in candidates:
        groups.setdefault(rec.source_key, []).append((rec, sig))
    for rec, _ in candidates:
        grp = groups[rec.source_key]
        if len({lv for _, lv in grp}) > 1:
            res.quarantine.append(Quarantined(rec.locator, rec.original_text,
                                              "conflicting duplicate: differing CEFR"))
        elif grp[0][0] is rec:
            if len(grp) > 1:
                rec.raw_metadata["merged_rows"] = [
                    {"locator": r.locator, "notes": r.raw_metadata.get("notes", ""),
                     "original_text": r.original_text} for r, _ in grp]
            res.records.append(rec)
            res.counts["imported"] += 1
        else:
            res.counts["duplicate_collapsed"] += 1
    res.counts["rejected"] = len(res.quarantine)
    return res
