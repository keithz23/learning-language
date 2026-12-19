"""Phase 6.2 slice C: reviewable English starter lists (curriculum/en/<theme>.csv).

The files are a human review surface. This module generates them from slice A candidates,
validates them, and summarizes review progress. It never marks anything reviewed: a row is
'pending' until a person sets decision, reviewer and reviewed_on. It writes no meanings,
translations or examples; the columns do not allow them.
"""
import csv
import re
import sqlite3
from collections import Counter
from pathlib import Path

from etl.identity import stable_id

LABEL = "Starter (curated)"
SCALE = "starter-curated"
LEVELS = ("A1", "A2")  # selection criterion 1: beginner starter set only
DECISIONS = ("pending", "keep", "drop", "unsure")
COLUMNS = ["lexeme_key", "headword", "pos", "cefr", "source_fields", "source_labels",
           "proposed_theme", "flags", "decision", "reviewer", "reviewed_on", "note"]
HUMAN_COLUMNS = ("decision", "reviewer", "reviewed_on", "note")
THIN_BELOW = 20  # a theme with fewer reviewed 'keep' rows than this is reported as thin
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_KEY = re.compile(r"en\|[^|]+\|[a-z-]+")

CRITERIA = [
    f"Label: {LABEL} (scale {SCALE}). This is a documented, project-owned selection. It is NOT an official CEFR-J, TOCFL, TBCL or TOEIC list.",
    "Source: CEFR-J Vocabulary Profile 1.5 (free to use with citation: Tono Laboratory, TUFS; see docs/SOURCES.json). Membership comes only from its own thematic tag columns via taxonomy/topic_map.csv (evidence: mapped).",
    "Criterion 1: levels A1 and A2 only (the beginner 'starter' set). B1/B2 stay in curriculum/en/_candidates/ for later.",
    "Criterion 2: a word is kept only if the theme is a core, everyday association of that word; loose tags (for example 'home' under Family) are dropped or marked unsure.",
    "Criterion 3: rows flagged multi-pos-lemma, multiword or has-variants need an explicit decision before use; other-themes:<x> marks a word that also appears in another theme (allowed, never duplicated inside one theme).",
    "Review: decision is pending until a person sets decision, reviewer and reviewed_on (YYYY-MM-DD). Only reviewed rows count as reviewed. Nothing here carries a meaning, translation or example.",
]


class CurriculumError(Exception):
    pass


def _read(path: Path):
    """Return (header_comment_lines, rows) ; '#' lines before the CSV header are comments."""
    text = Path(path).read_text(encoding="utf-8")
    lines = text.splitlines()
    i = 0
    comments = []
    while i < len(lines) and lines[i].startswith("#"):
        comments.append(lines[i])
        i += 1
    reader = csv.DictReader(lines[i:])
    cols = reader.fieldnames
    if cols != COLUMNS:
        raise CurriculumError(f"{Path(path).name}: columns are {cols}, expected {COLUMNS}")
    return comments, list(reader)


def _write(path: Path, rows) -> None:
    with open(path, "w", encoding="utf-8", newline="") as fh:
        for c in CRITERIA:
            fh.write(f"# {c}\n")
        w = csv.DictWriter(fh, fieldnames=COLUMNS, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def generate(candidates_dir: Path, out_dir: Path) -> dict:
    """Create or refresh curriculum/en/<theme>.csv from slice A candidates.

    Existing human decisions are preserved by lexeme_key. A previously listed key that is no longer a
    candidate is kept only if a person touched it (decision != pending); it is reported as 'stale'.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    report = {}
    for cand in sorted(Path(candidates_dir).glob("*.csv")):
        theme = cand.stem
        with open(cand, encoding="utf-8", newline="") as fh:
            src = [r for r in csv.DictReader(fh) if r["cefr"] in LEVELS]
        target = out_dir / f"{theme}.csv"
        old = {}
        if target.exists():
            _, rows = _read(target)
            old = {r["lexeme_key"]: r for r in rows}
        rows, seen = [], set()
        for r in sorted(src, key=lambda r: (r["cefr"], r["headword"].casefold(), r["pos"])):
            seen.add(r["lexeme_key"])
            prev = old.get(r["lexeme_key"])
            row = {"lexeme_key": r["lexeme_key"], "headword": r["headword"], "pos": r["pos"], "cefr": r["cefr"],
                   "source_fields": r["source_fields"], "source_labels": r["source_labels"],
                   "proposed_theme": theme, "flags": r["flags"], "decision": "pending",
                   "reviewer": "", "reviewed_on": "", "note": ""}
            if prev:
                for k in HUMAN_COLUMNS:
                    row[k] = prev[k]
            rows.append(row)
        stale = [k for k, r in old.items() if k not in seen and r["decision"] != "pending"]
        for k in stale:
            rows.append(old[k])
        _write(target, rows)
        report[theme] = {"rows": len(rows), "by_cefr": dict(sorted(Counter(r["cefr"] for r in rows).items())),
                         "preserved_decisions": sum(1 for r in rows if r["decision"] != "pending"),
                         "stale": stale}
    return report


def validate_file(path: Path, dictionary_content_db: Path | None = None) -> list:
    """Return a list of problems (empty = valid)."""
    path = Path(path)
    theme = path.stem
    problems = []
    try:
        comments, rows = _read(path)
    except CurriculumError as e:
        return [str(e)]
    if not any(LABEL in c for c in comments):
        problems.append(f"{path.name}: header must state the label {LABEL!r}")
    seen = set()
    for n, r in enumerate(rows, start=1):
        w = f"{path.name} row {n} ({r.get('lexeme_key')})"
        if None in r or any(v is None for v in r.values()):
            problems.append(f"{w}: wrong number of fields")
            continue
        k = r["lexeme_key"]
        if not _KEY.fullmatch(k):
            problems.append(f"{w}: malformed lexeme_key")
        elif k.split("|")[2] != r["pos"]:
            problems.append(f"{w}: pos does not match the key")
        if k in seen:
            problems.append(f"{w}: duplicate key")
        seen.add(k)
        if r["cefr"] not in LEVELS:
            problems.append(f"{w}: cefr {r['cefr']!r} outside the starter levels {LEVELS}")
        if not r["source_fields"].strip() or not r["source_labels"].strip():
            problems.append(f"{w}: missing source tag")
        if r["proposed_theme"] != theme:
            problems.append(f"{w}: proposed_theme {r['proposed_theme']!r} != file theme {theme!r}")
        d = r["decision"]
        if d not in DECISIONS:
            problems.append(f"{w}: invalid decision {d!r}")
        elif d == "pending":
            if r["reviewer"] or r["reviewed_on"]:
                problems.append(f"{w}: pending row must not carry a reviewer or date")
        else:
            if not r["reviewer"].strip():
                problems.append(f"{w}: {d} without reviewer")
            if not _DATE.fullmatch(r["reviewed_on"] or ""):
                problems.append(f"{w}: {d} without a YYYY-MM-DD reviewed_on")
    if dictionary_content_db is not None and rows:
        con = sqlite3.connect(f"file:{Path(dictionary_content_db).resolve()}?mode=ro", uri=True)
        try:
            ids = {r["lexeme_key"]: stable_id(r["lexeme_key"]) for r in rows if _KEY.fullmatch(r["lexeme_key"])}
            found = set()
            vals = list(ids.values())
            for i in range(0, len(vals), 400):
                chunk = vals[i:i + 400]
                found.update(x[0] for x in con.execute(
                    f"SELECT id FROM lexeme WHERE id IN ({','.join('?' * len(chunk))})", chunk))
        finally:
            con.close()
        for k, v in ids.items():
            if v not in found:
                problems.append(f"{path.name}: {k} does not resolve to a lexeme in the dictionary pack")
    return problems


def summarize(curriculum_dir: Path, themes, *, thin_below: int = THIN_BELOW) -> dict:
    """Per-theme review progress. `themes` lists every expected theme so an absent file is reported."""
    out = {}
    for theme in sorted(themes):
        p = Path(curriculum_dir) / f"{theme}.csv"
        if not p.exists():
            out[theme] = {"file": False, "rows": 0, "reviewed": 0, "keep": 0, "thin": True}
            continue
        _, rows = _read(p)
        c = Counter(r["decision"] for r in rows)
        keep = c["keep"]
        out[theme] = {"file": True, "rows": len(rows), "by_cefr": dict(sorted(Counter(r["cefr"] for r in rows).items())),
                      "pending": c["pending"], "keep": keep, "drop": c["drop"], "unsure": c["unsure"],
                      "reviewed": len(rows) - c["pending"], "thin": keep < thin_below}
    return out


def checklist_markdown(curriculum_dir: Path, themes) -> str:
    """A printable review checklist. Reviewing means editing the CSV (decision, reviewer, reviewed_on); this
    file is generated and never read back, so it cannot approve anything."""
    out = ["# Starter vocabulary review checklist (generated; do not edit)", "",
           f"Label for approved content: **{LABEL}**. Generated from `curriculum/en/<theme>.csv`; "
           "approve by editing the CSV, then re-run `python3 -m etl.cli curriculum --checklist`.", "",
           "How to review a row: keep it only if the theme is a core everyday association of the word "
           "(criteria in each CSV header). Set `decision` to keep / drop / unsure, and fill `reviewer` "
           "and `reviewed_on` (YYYY-MM-DD). Rows with flags need an explicit look.", ""]
    for theme in sorted(themes):
        p = Path(curriculum_dir) / f"{theme}.csv"
        if not p.exists():
            out += [f"## {theme}", "", "_file missing_", ""]
            continue
        _, rows = _read(p)
        c = Counter(r["decision"] for r in rows)
        out += [f"## {theme} — {len(rows)} rows: {c['keep']} approved (keep), {c['drop']} dropped, "
                f"{c['unsure']} unsure, {c['pending']} pending", ""]
        if not rows:
            out += ["No source tag exists for this theme; nothing to review until a licensed or "
                    "hand-authored source is supplied.", ""]
            continue
        out += ["| Status | Word | POS | Level | Source tag | Flags |", "|---|---|---|---|---|---|"]
        for r in rows:
            mark = {"keep": "[x] keep", "drop": "[-] drop", "unsure": "[?] unsure"}.get(r["decision"], "[ ] pending")
            out.append(f"| {mark} | {r['headword']} | {r['pos']} | {r['cefr']} | "
                       f"{r['source_fields']}: {r['source_labels']} | {r['flags']} |")
        out.append("")
    return "\n".join(out) + "\n"


LESSON_SIZE = 10


def load_titles(themes_csv: Path) -> dict:
    with open(themes_csv, encoding="utf-8", newline="") as fh:
        out = {}
        for r in csv.DictReader(fh):
            if not r.get("title"):
                raise CurriculumError(f"theme {r['theme']!r} has no title in {themes_csv.name}")
            out[r["theme"]] = r["title"]
        return out


def approved_rows(curriculum_dir: Path, theme: str) -> list:
    """Rows a person approved (decision keep with reviewer and date). Nothing else can enter a pack."""
    p = Path(curriculum_dir) / f"{theme}.csv"
    if not p.exists():
        return []
    problems = validate_file(p)
    if problems:
        raise CurriculumError(f"{p.name} is invalid, refusing to build from it: {problems[0]}")
    return [r for r in _read(p)[1] if r["decision"] == "keep"]


def to_spec(curriculum_dir: Path, candidates_dir: Path, themes_csv: Path, source: dict, *, pack_id: str,
            pack_version: str, dictionary: dict | None = None) -> dict:
    """Learning-pack spec from approved rows only. Raises CurriculumError when nothing is approved."""
    titles = load_titles(themes_csv)
    topics, lessons, members = [], [], []
    for order, theme in enumerate(sorted(titles)):
        rows = approved_rows(curriculum_dir, theme)
        if not rows:
            continue
        cand = {}
        cp = Path(candidates_dir) / f"{theme}.csv"
        if cp.exists():
            with open(cp, encoding="utf-8", newline="") as fh:
                cand = {r["lexeme_key"]: r for r in csv.DictReader(fh)}
        topics.append({"slug": theme, "language": "en", "titleEn": titles[theme], "order": order})
        for level in LEVELS:
            at = [r for r in rows if r["cefr"] == level]
            for n in range(0, len(at), LESSON_SIZE):
                chunk = at[n:n + LESSON_SIZE]
                items = []
                for r in chunk:
                    c = cand.get(r["lexeme_key"])
                    if c is None:
                        raise CurriculumError(f"{theme}: {r['lexeme_key']} has no source record in the candidates")
                    items.append({"lexemeRef": stable_id(r["lexeme_key"]), "evidence": "reviewed",
                                  "reviewedBy": r["reviewer"], "reviewedOn": r["reviewed_on"],
                                  "source": {"release": source["slug"], "key": c["source_key"], "locator": c["source_locator"]}})
                    members.append({"topic": theme, "lexemeRef": stable_id(r["lexeme_key"]), "evidence": "reviewed",
                                    "reviewedBy": r["reviewer"], "reviewedOn": r["reviewed_on"],
                                    "source": {"release": source["slug"], "key": c["source_key"], "locator": c["source_locator"]}})
                part = n // LESSON_SIZE + 1
                lessons.append({"slug": f"starter-{theme}-{level.lower()}-{part}", "language": "en", "topic": theme,
                                "titleEn": f"{titles[theme]} · {level} · {part}", "levelScale": SCALE, "levelLabel": level,
                                "curationLabel": LABEL, "order": order * 100 + LEVELS.index(level) * 10 + part, "items": items})
    if not lessons:
        raise CurriculumError("no approved entries: nothing to build (every row is pending, dropped or unsure)")
    seen, uniq = set(), []
    for m in members:  # a word kept in two lessons of one theme is still one member
        k = (m["topic"], m["lexemeRef"])
        if k not in seen:
            seen.add(k); uniq.append(m)
    spec = {"packId": pack_id, "packVersion": pack_version, "fixture": False, "redistributable": bool(source.get("redistributable", False)),
            "locales": ["en"], "sourceReleases": [dict(source)], "topics": topics, "members": uniq, "lessons": lessons}
    if dictionary:
        spec["dictionaryPack"] = dictionary
    return spec
