"""Phase 6.2 slice A: recover CEFR-J thematic tags as reviewable topic candidates.

Reads only the CEFR-J CSV (already in raw/, read-only) through the existing adapter, so every row
resolves to the same lexeme id the dictionary pack uses. No mapping is invented: a tag becomes a
topic only through a row of taxonomy/topic_map.csv (with a rule id); everything else is reported
as unmapped, non-topic or stray. Evidence class of every mapped tag is 'mapped'.
"""
import csv
import io
import json
import sqlite3
from collections import Counter
from pathlib import Path

from etl.identity import en_identity_key, stable_id
from etl.normalize import clean

TAG_FIELDS = ("CoreInventory 1", "CoreInventory 2", "Threshold")
KINDS = ("topic", "non-topic", "stray")
CANDIDATE_COLUMNS = ["lexeme_id", "lexeme_key", "headword", "pos", "cefr", "source_fields",
                     "source_labels", "topic_slugs", "rule_ids", "source_key", "source_locator", "flags"]


def norm_label(label: str) -> str:
    """Case-insensitive, whitespace-collapsed key. Never fuzzy: variants must be listed in the map."""
    return " ".join(clean(label).casefold().split())


class TopicMap:
    def __init__(self, rows):
        self.by_key = {}
        for r in rows:
            if r["kind"] not in KINDS:
                raise ValueError(f"topic map: bad kind {r['kind']!r} for {r['source_label']!r}")
            if r["source_field"] not in TAG_FIELDS:
                raise ValueError(f"topic map: bad source_field {r['source_field']!r}")
            if r["kind"] == "topic" and not r["topic_slug"]:
                raise ValueError(f"topic map: topic row without slug: {r['source_label']!r}")
            if r["kind"] != "topic" and r["topic_slug"]:
                raise ValueError(f"topic map: {r['kind']} row must not have a slug: {r['source_label']!r}")
            if not r["rule_id"]:
                raise ValueError(f"topic map: row without rule_id: {r['source_label']!r}")
            key = (r["source_field"], norm_label(r["source_label"]))
            if key in self.by_key:
                raise ValueError(f"topic map: duplicate entry for {key!r}")
            self.by_key[key] = r

    def lookup(self, field, label):
        return self.by_key.get((field, norm_label(label)))


def load_topic_map(path: Path) -> TopicMap:
    with open(path, encoding="utf-8", newline="") as fh:
        return TopicMap(list(csv.DictReader(fh)))


def load_themes(path: Path) -> dict:
    """theme -> ordered list of topic slugs (a theme with no slug is declared empty)."""
    themes = {}
    with open(path, encoding="utf-8", newline="") as fh:
        for r in csv.DictReader(fh):
            slugs = themes.setdefault(r["theme"], [])
            if r["topic_slug"]:
                slugs.append(r["topic_slug"])
    return themes


def _rows_of(rec, header):
    """Yield (locator, csv row dict) for a parsed record and any rows collapsed into it."""
    meta = rec.raw_metadata
    yield rec.locator, {k: meta.get(k, "") for k in TAG_FIELDS}
    for m in meta.get("merged_rows", [])[1:]:
        parsed = next(csv.reader(io.StringIO(m["original_text"])))
        row = dict(zip(header, parsed))
        yield m["locator"], {k: row.get(k, "") for k in TAG_FIELDS}


def extract(result, header, tmap: TopicMap):
    """Classify every tag occurrence of the imported records.

    Returns (entries, occurrences). One entry per lexeme; occurrences is a list of dicts with the
    classification so counts can be reconciled: occurrences = mapped + non-topic + stray + unmapped.
    """
    entries, occ = {}, []
    for rec in sorted(result.records, key=lambda r: r.source_key):
        f = rec.fields
        key = en_identity_key(f["lemma"], f["pos"])
        tags = []
        for locator, row in _rows_of(rec, header):
            for field in TAG_FIELDS:
                label = clean(row[field])
                if not label:
                    continue
                hit = tmap.lookup(field, label)
                cls = hit["kind"] if hit else "unmapped"
                o = {"lexeme_key": key, "headword": f["lemma"], "pos": f["pos"], "field": field,
                     "label": label, "class": cls, "slug": hit["topic_slug"] if hit else "",
                     "rule_id": hit["rule_id"] if hit else "", "locator": locator}
                occ.append(o)
                tags.append(o)
        if tags:
            entries[key] = {"lexeme_id": stable_id(key), "lexeme_key": key, "headword": f["lemma"],
                            "pos": f["pos"], "cefr": f["level"], "tags": tags,
                            "locator": rec.locator, "source_key": rec.source_key,
                            "variants": list(f["variants"])}
    return entries, occ


def summarize(result, occ, entries) -> dict:
    classes = Counter(o["class"] for o in occ)
    per_field = Counter(o["field"] for o in occ)
    unmapped = Counter((o["field"], o["label"]) for o in occ if o["class"] == "unmapped")
    stray = Counter((o["field"], o["label"]) for o in occ if o["class"] == "stray")
    nontopic = Counter((o["field"], o["label"]) for o in occ if o["class"] == "non-topic")
    slugs = Counter()
    for e in entries.values():
        for s in {t["slug"] for t in e["tags"] if t["class"] == "topic"}:
            slugs[s] += 1
    by_level = Counter(e["cefr"] for e in entries.values())
    by_pos = Counter(e["pos"] for e in entries.values())
    report = {
        "source_rows": result.counts["input"],
        "imported_rows": result.counts["imported"],
        "rows_with_any_tag": len(entries),
        "tag_occurrences": len(occ),
        "occurrences_by_class": dict(sorted(classes.items())),
        "occurrences_by_field": dict(sorted(per_field.items())),
        "reconciles": len(occ) == sum(classes.values()),
        "unmapped_labels": [{"field": f, "label": lb, "count": n} for (f, lb), n in sorted(unmapped.items())],
        "stray_values": [{"field": f, "label": lb, "count": n} for (f, lb), n in sorted(stray.items())],
        "non_topic_labels": [{"field": f, "label": lb, "count": n} for (f, lb), n in sorted(nontopic.items())],
        "lexemes_per_topic_slug": dict(sorted(slugs.items())),
        "tagged_by_cefr": dict(sorted(by_level.items())),
        "tagged_by_pos": dict(sorted(by_pos.items())),
    }
    return report


def lemma_pos_map(result) -> dict:
    """casefolded lemma -> set of POS over all imported CEFR-J rows (for the multi-pos flag)."""
    m = {}
    for rec in result.records:
        m.setdefault(rec.fields["lemma"].casefold(), set()).add(rec.fields["pos"])
    return m


def _flags(e, theme, themes, pos_map):
    """Mechanical review hints only; they never change what is a candidate."""
    out = []
    if pos_map and len(pos_map.get(e["headword"].casefold(), ())) > 1:
        out.append("multi-pos-lemma")
    if " " in e["headword"]:
        out.append("multiword")
    if e.get("variants"):
        out.append("has-variants")
    mine = {t["slug"] for t in e["tags"] if t["class"] == "topic"}
    others = sorted(th for th, sl in (themes or {}).items() if th != theme and mine & set(sl))
    if others:
        out.append("other-themes:" + "|".join(others))
    return ";".join(out)


def candidate_rows(entries, slugs, *, theme=None, themes=None, pos_map=None):
    """Candidate rows for a theme: lexemes with at least one mapped tag in `slugs`."""
    out = []
    want = set(slugs)
    for e in entries.values():
        hit = [t for t in e["tags"] if t["class"] == "topic" and t["slug"] in want]
        if not hit:
            continue
        out.append({
            "lexeme_id": e["lexeme_id"], "lexeme_key": e["lexeme_key"], "headword": e["headword"],
            "pos": e["pos"], "cefr": e["cefr"],
            "source_fields": ";".join(sorted({t["field"] for t in hit})),
            "source_labels": ";".join(sorted({t["label"] for t in hit})),
            "topic_slugs": ";".join(sorted({t["slug"] for t in hit})),
            "rule_ids": ";".join(sorted({t["rule_id"] for t in hit})),
            "source_key": e["source_key"], "source_locator": e["locator"],
            "flags": _flags(e, theme, themes, pos_map),
        })
    out.sort(key=lambda r: (r["cefr"], r["headword"].casefold(), r["pos"], r["lexeme_key"]))
    return out


def write_candidates(out_dir: Path, entries, themes: dict, pos_map=None) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    counts = {}
    for theme, slugs in sorted(themes.items()):
        rows = candidate_rows(entries, slugs, theme=theme, themes=themes, pos_map=pos_map)
        with open(out_dir / f"{theme}.csv", "w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=CANDIDATE_COLUMNS, lineterminator="\n")
            w.writeheader()
            w.writerows(rows)
        counts[theme] = {"candidates": len(rows),
                         "by_cefr": dict(sorted(Counter(r["cefr"] for r in rows).items()))}
    return counts


def resolve_in_pack(entries, content_db: Path) -> dict:
    """Check that candidate lexeme ids exist in a dictionary pack (read-only)."""
    con = sqlite3.connect(f"file:{content_db}?mode=ro", uri=True)
    try:
        ids = [e["lexeme_id"] for e in entries.values()]
        found = set()
        for i in range(0, len(ids), 400):
            chunk = ids[i:i + 400]
            q = ",".join("?" * len(chunk))
            found.update(r[0] for r in con.execute(f"SELECT id FROM lexeme WHERE id IN ({q})", chunk))
    finally:
        con.close()
    missing = sorted(e["lexeme_key"] for e in entries.values() if e["lexeme_id"] not in found)
    return {"checked": len(ids), "resolved": len(ids) - len(missing), "unresolved": missing}


def write_report(path: Path, report: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, sort_keys=True, indent=2, ensure_ascii=False) + "\n",
                    encoding="utf-8")
