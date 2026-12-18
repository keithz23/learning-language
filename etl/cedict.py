"""Adapter for CC-CEDICT (plain .txt or .txt.gz)."""
import gzip
import re
from pathlib import Path

from etl.normalize import clean
from etl.records import AdapterResult, Parsed, Quarantined

_ENTRY = re.compile(r"^(\S+) (\S+) \[([^\]]*)\] /(.*)/$")


def _open(path: Path):
    path = Path(path)
    if path.suffix == ".gz":
        return gzip.open(path, "rt", encoding="utf-8-sig", newline="")
    return open(path, encoding="utf-8-sig", newline="")


def read_cedict_header(path: Path) -> dict:
    """Return `#! key=value` header metadata (stops at the first entry line)."""
    meta = {}
    with _open(path) as fh:
        for line in fh:
            line = line.rstrip("\r\n")
            if line.startswith("#!"):
                key, sep, val = line[2:].strip().partition("=")
                if sep:
                    meta[key.strip()] = val.strip()
            elif line.strip() and not line.startswith("#"):
                break
    return meta


def parse_cedict(path: Path) -> AdapterResult:
    res = AdapterResult()
    seen = {}  # source_key -> glosses
    with _open(path) as fh:
        for n, raw in enumerate(fh, start=1):
            line = raw.rstrip("\r\n")
            if not line.strip() or line.startswith("#"):
                continue
            loc = f"line {n}"
            res.counts["input"] += 1
            m = _ENTRY.match(line)
            if not m:
                res.quarantine.append(Quarantined(loc, line, "malformed entry"))
                continue
            trad, simp, pinyin, body = clean(m.group(1)), clean(m.group(2)), m.group(3), m.group(4)
            glosses = [g for g in (clean(p) for p in body.split("/")) if g]
            if not glosses:
                res.quarantine.append(Quarantined(loc, line, "empty gloss"))
                continue
            key = f"{trad}|{simp}|{pinyin}"
            if key in seen:
                if seen[key] == glosses:
                    res.counts["duplicate_collapsed"] += 1
                else:
                    res.quarantine.append(Quarantined(loc, line, "conflicting duplicate: differing glosses"))
                continue
            seen[key] = glosses
            res.records.append(Parsed(
                source_key=key, locator=loc, original_text=line, raw_metadata={},
                fields={"trad": trad, "simp": simp, "pinyin_numbered": pinyin, "glosses": glosses}))
            res.counts["imported"] += 1
    res.counts["rejected"] = len(res.quarantine)
    return res
