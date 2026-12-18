"""Staging reports: parsed.jsonl, quarantine.jsonl, report.json (deterministic)."""
import json
from collections import Counter
from dataclasses import asdict
from pathlib import Path

from etl.hashing import sha256_file  # re-export; do not duplicate
from etl.records import AdapterResult

__all__ = ["sha256_file", "write_staging"]


def _line(obj) -> str:
    return json.dumps(obj, sort_keys=True, ensure_ascii=False) + "\n"


def write_staging(staging_root: Path, slug: str, release: str, result: AdapterResult) -> None:
    out = Path(staging_root) / slug / release
    out.mkdir(parents=True, exist_ok=True)
    parsed = sorted(result.records, key=lambda r: r.source_key)
    quar = sorted(result.quarantine, key=lambda q: (q.locator, q.reason, q.original_text))
    with open(out / "parsed.jsonl", "w", encoding="utf-8", newline="\n") as fh:
        for rec in parsed:
            fh.write(_line(asdict(rec)))
    with open(out / "quarantine.jsonl", "w", encoding="utf-8", newline="\n") as fh:
        for q in quar:
            fh.write(_line(asdict(q)))
    report = {
        "slug": slug,
        "release": release,
        "counts": dict(result.counts),
        "reasons": dict(sorted(Counter(q.reason for q in quar).items())),
        "missingness": {"vi_glosses": 0, "audio": 0},
    }
    levels = Counter(r.fields["level"] for r in parsed if "level" in r.fields)
    if levels:
        report["per_level"] = dict(sorted(levels.items()))
    (out / "report.json").write_text(
        json.dumps(report, sort_keys=True, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
