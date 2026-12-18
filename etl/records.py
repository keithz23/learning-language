"""Shared adapter result types."""
from dataclasses import dataclass, field


@dataclass
class Parsed:
    source_key: str
    locator: str
    original_text: str
    raw_metadata: dict
    fields: dict


@dataclass
class Quarantined:
    locator: str
    original_text: str
    reason: str


@dataclass
class AdapterResult:
    records: list = field(default_factory=list)
    quarantine: list = field(default_factory=list)
    counts: dict = field(default_factory=lambda: {
        "input": 0, "imported": 0, "rejected": 0, "duplicate_collapsed": 0})
