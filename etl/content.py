"""Content track: reviewable DRAFT reading passages (curriculum/reading/<lang>/<slug>.json) and their assembly into a reading pack.

This is the authoring and review layer in front of the existing reading pack builder (etl/reading.py); it adds no second pack format.
A draft carries the passage text, a Vietnamese translation per sentence, vocabulary references (by dictionary headword, resolved to the
stable lexeme id), comprehension questions with explanations, curated difficulty and topic labels, and provenance (how it was generated).
Optional fields for later phases (grammar references, audio/transcript references, Vietnamese explanations) are validated here and are
NOT written to a pack yet (reading.sqlite v1 has no table for them).

Review is per facet (text, translation, vocab, questions, labels, source). Only a person can set a facet to 'approved' (the review tool
records their name and date). A passage enters a production pack only when EVERY facet is approved. Generated drafts start 'pending'.
The one exception is assemble(preview=True): an explicitly labelled, non-redistributable fixture pack of unreviewed drafts for sideloading
onto a test device; it is refused by the bundling gate and by --require-real.
"""
import datetime
import json
import os
import re
import sqlite3
import tempfile
import threading
from pathlib import Path

from etl import reading as R

LANGS = ("en", "zh")
FACETS = ("text", "translation", "vocab", "questions", "labels", "source")
STATUSES = ("pending", "approved", "rejected", "needs-correction")
SCALE, LABEL_NAME = "reading-curated", "Reading (curated)"
LEVELS = ("Beginner 1", "Beginner 2")  # curated labels; never CEFR, TOCFL, TBCL or TOEIC
GEN_METHODS = ("ai-assisted-original", "human-original", "source-text")
RELEASE_SLUG = "project-original-drafts"
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_NAME = re.compile(r"[A-Za-z0-9 ._@-]{1,40}")
_SLUG = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_LOCK = threading.Lock()
KINDS = R.KINDS
TOP_KEYS = {"slug", "language", "title", "titleAlt", "summary", "topic", "topicTitleEn", "topicTitleZh", "levelScale", "levelLabel", "curationLabel",
            "order", "generation", "paragraphs", "vocab", "questions", "grammar", "audio", "reviews"}


class ContentError(Exception):
    pass


def _dir(root: Path, lang: str) -> Path:
    if lang not in LANGS:
        raise ContentError(f"unknown language {lang!r}")
    return Path(root) / "reading" / lang


def list_slugs(root: Path, lang: str) -> list:
    d = _dir(root, lang)
    return sorted(p.stem for p in d.glob("*.json")) if d.exists() else []


def load(root: Path, lang: str, slug: str) -> dict:
    p = _dir(root, lang) / f"{slug}.json"
    if not _SLUG.fullmatch(slug) or not p.exists():
        raise ContentError(f"no such draft {lang}/{slug}")
    return json.loads(p.read_text(encoding="utf-8"))


def save(root: Path, d: dict) -> None:
    """Validate then replace atomically. A file that does not validate is never written."""
    problems = validate(d)
    if problems:
        raise ContentError(f"{d.get('slug')}: {problems[0]}")
    p = _dir(root, d["language"]) / f"{d['slug']}.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=p.parent, prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(d, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
        os.replace(tmp, p)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def new_reviews() -> dict:
    return {f: {"status": "pending", "by": "", "on": "", "note": ""} for f in FACETS}


def sentences(d: dict) -> list:
    """Flat list of (paragraph index, sentence dict) in reading order."""
    return [(pi, s) for pi, para in enumerate(d.get("paragraphs", [])) for s in para]


def validate(d: dict) -> list:
    """Structural problems of one draft (empty list = well formed). Dictionary references are checked separately by resolve()."""
    out = []
    add = out.append
    if not isinstance(d, dict):
        return ["not an object"]
    extra = set(d) - TOP_KEYS
    if extra:
        add(f"unknown keys {sorted(extra)}")
    slug, lang = d.get("slug"), d.get("language")
    if not isinstance(slug, str) or not _SLUG.fullmatch(slug):
        add("slug must be lowercase letters, digits and hyphens")
    if lang not in LANGS:
        add("language must be en or zh")
        return out
    for k in ("title", "summary"):
        if not isinstance(d.get(k), str) or not d[k].strip():
            add(f"{k} is required")
    if not isinstance(d.get("topic"), str) or not _SLUG.fullmatch(d.get("topic") or ""):
        add("topic must be a slug")
    if d.get("levelScale") != SCALE or d.get("curationLabel") != LABEL_NAME or d.get("levelLabel") not in LEVELS:
        add(f"level must be scale {SCALE!r}, curationLabel {LABEL_NAME!r} and one of {LEVELS} (curated, never an official scale)")
    g = d.get("generation")
    if not (isinstance(g, dict) and g.get("method") in GEN_METHODS and isinstance(g.get("tool"), str) and _DATE.fullmatch(str(g.get("date", "")))):
        add("generation needs method, tool and date (record how the draft was made)")
    elif g["method"] == "ai-assisted-original" and not g.get("note"):
        add("generation.note must say what was asked and what a human must still check")
    paras = d.get("paragraphs")
    if not isinstance(paras, list) or not paras:
        return out + ["paragraphs missing"]
    n = 0
    for pi, para in enumerate(paras):
        if not isinstance(para, list) or not para:
            add(f"paragraph {pi} is empty")
            continue
        for s in para:
            n += 1
            if not (isinstance(s, dict) and isinstance(s.get("text"), str) and s["text"].strip()):
                add(f"sentence {n - 1} needs text")
            elif not (isinstance(s.get("vi"), str) and s["vi"].strip()):
                add(f"sentence {n - 1} needs a Vietnamese translation (vi)")
            elif lang == "zh" and re.search(r"[A-Za-z]{3,}", s["text"]):
                add(f"sentence {n - 1}: Latin words in a Chinese passage")
    for i, v in enumerate(d.get("vocab") or []):
        if not (isinstance(v, dict) and isinstance(v.get("surface"), str) and isinstance(v.get("headword"), str)):
            add(f"vocab {i} needs surface and headword")
        elif v.get("sentence") is not None and not (isinstance(v["sentence"], int) and 0 <= v["sentence"] < n):
            add(f"vocab {i}: sentence index outside the passage")
        elif not any(v["surface"] in s["text"] for _, s in sentences(d) if isinstance(s, dict) and "text" in s):
            add(f"vocab {i}: surface {v['surface']!r} does not occur in the text")
    qs = d.get("questions")
    if not isinstance(qs, list) or len(qs) < 1:
        add("at least one question is required")
    for i, q in enumerate(qs or []):
        if not isinstance(q, dict) or q.get("kind") not in KINDS:
            add(f"question {i}: kind must be one of {KINDS}")
            continue
        for k in ("prompt", "explanation"):
            if not isinstance(q.get(k), str) or not q[k].strip():
                add(f"question {i} needs {k}")
        ch = q.get("choices")
        if not isinstance(ch, list) or not all(isinstance(c, dict) and isinstance(c.get("text"), str) and c["text"].strip() and isinstance(c.get("correct"), bool) for c in ch):
            add(f"question {i}: choices must be a list of text/correct")
            continue
        ok = sum(c["correct"] for c in ch)
        if q["kind"] == "cloze":
            if R.CLOZE_BLANK not in q.get("prompt", "") or ok != len(ch) or not ch:
                add(f"question {i}: cloze needs {R.CLOZE_BLANK!r} in the prompt and all choices correct (accepted answers)")
        else:
            lo, hi = (2, 2) if q["kind"] == "tf" else (2, 6)
            if not lo <= len(ch) <= hi or ok != 1:
                add(f"question {i}: {q['kind']} needs {lo}-{hi} choices and exactly one correct")
            if len({c["text"].strip() for c in ch}) != len(ch):
                add(f"question {i}: duplicate choices")
        s = q.get("sentence")
        if s is not None and not (isinstance(s, int) and 0 <= s < n):
            add(f"question {i}: sentence index outside the passage")
    for i, gr in enumerate(d.get("grammar") or []):
        if not (isinstance(gr, dict) and isinstance(gr.get("slug"), str) and isinstance(gr.get("note"), str)):
            add(f"grammar {i} needs slug and note")
    a = d.get("audio")
    if a is not None and not (isinstance(a, dict) and a.get("status") in ("none", "planned")):
        add("audio must be null or {status: none|planned} until Phase 9 defines audio packs")
    rv = d.get("reviews")
    if not isinstance(rv, dict) or set(rv) != set(FACETS):
        add(f"reviews must have exactly the facets {FACETS}")
    else:
        for f, r in rv.items():
            if not isinstance(r, dict) or r.get("status") not in STATUSES:
                add(f"reviews.{f}.status must be one of {STATUSES}")
            elif r["status"] == "pending" and (r.get("by") or r.get("on")):
                add(f"reviews.{f}: pending must not carry a reviewer")
            elif r["status"] != "pending" and not (_NAME.fullmatch(r.get("by") or "") and _DATE.fullmatch(str(r.get("on", "")))):
                add(f"reviews.{f}: a decision needs the reviewer's name and a date")
    return out


def is_approved(d: dict) -> bool:
    return all(d["reviews"][f]["status"] == "approved" for f in FACETS)


def overall(d: dict) -> str:
    st = [d["reviews"][f]["status"] for f in FACETS]
    if all(s == "approved" for s in st):
        return "approved"
    if "rejected" in st:
        return "rejected"
    if "needs-correction" in st:
        return "needs-correction"
    return "in-review" if "approved" in st else "pending"


# ------------------------------------------------------------------ dictionary references

def _lex(con, lang: str, key: str) -> list:
    rows = con.execute("SELECT id, lemma, part_of_speech FROM lexeme WHERE language_code=? AND lookup_key=? ORDER BY id", (lang, key)).fetchall()
    out = []
    for lid, lemma, pos in rows:
        gl = [r[0] for r in con.execute("SELECT g.text FROM sense s JOIN gloss g ON g.sense_id=s.id WHERE s.lexeme_id=? LIMIT 6", (lid,))]
        out.append({"id": lid, "lemma": lemma, "pos": pos or "", "gloss": "; ".join(gl)})
    return out


def resolve(d: dict, dictionary_dir: Path) -> list:
    """For each vocab entry: the matching dictionary lexemes. Sets lexemeRef when exactly one lexeme matches (or one matches the given pos).
    Returns per-entry results [{headword, status: resolved|ambiguous|missing, candidates}]. Never invents a reference."""
    con = sqlite3.connect(f"file:{Path(dictionary_dir) / 'content.sqlite'}?mode=ro", uri=True)
    try:
        res = []
        for v in d.get("vocab", []):
            key = v["headword"].lower() if d["language"] == "en" else v["headword"]
            cands = _lex(con, d["language"], key)
            if v.get("hint"):
                hit = [c for c in cands if v["hint"].lower() in c["gloss"].lower()]
                cands = hit or cands
            if v.get("pos"):
                narrowed = [c for c in cands if c["pos"] == v["pos"]]
                cands = narrowed or cands
            if len(cands) == 1:
                v["lexemeRef"] = cands[0]["id"]
                res.append({"headword": v["headword"], "status": "resolved", "candidates": cands})
            elif not cands:
                v.pop("lexemeRef", None)
                res.append({"headword": v["headword"], "status": "missing", "candidates": []})
            else:
                if v.get("lexemeRef") not in {c["id"] for c in cands}:
                    v.pop("lexemeRef", None)
                res.append({"headword": v["headword"], "status": "ambiguous", "candidates": cands})
        return res
    finally:
        con.close()


def check_refs(d: dict, dictionary_dir: Path) -> list:
    return [f"vocab {r['headword']!r}: {r['status']} in the dictionary" for r in resolve(copy_of(d), dictionary_dir) if r["status"] != "resolved"]


def copy_of(d: dict) -> dict:
    return json.loads(json.dumps(d))


# ------------------------------------------------------------------ review decisions

def apply_facet(root: Path, lang: str, slug: str, facet: str, decision: str, reviewer: str, note: str = "", today=None) -> dict:
    if facet not in FACETS:
        raise ContentError(f"facet must be one of {FACETS}")
    if decision not in STATUSES:
        raise ContentError(f"decision must be one of {STATUSES}")
    if decision != "pending" and not _NAME.fullmatch(reviewer or ""):
        raise ContentError("enter your name (letters, digits, space . _ @ -, up to 40) to record a decision")
    if len(note) > 300 or "\n" in note or "\r" in note:
        raise ContentError("note must be a single line of at most 300 characters")
    with _LOCK:
        d = load(root, lang, slug)
        d["reviews"][facet] = {"status": decision, "by": "" if decision == "pending" else reviewer,
                               "on": "" if decision == "pending" else (today or datetime.date.today()).isoformat(), "note": note}
        save(root, d)
        return d


EDITABLE = ("title", "titleAlt", "summary", "topic", "levelLabel")


def apply_edit(root: Path, lang: str, slug: str, patch: dict, reviewer: str, today=None) -> dict:
    """Edit text fields: a sentence's text or Vietnamese, a question's prompt/explanation, a choice, or a label. Any edit resets the
    review of the facet it touches to 'pending' (the edited content has not been reviewed), and requires the editor's name."""
    if not _NAME.fullmatch(reviewer or ""):
        raise ContentError("enter your name to edit")
    with _LOCK:
        d = load(root, lang, slug)
        touched = set()
        for e in patch.get("sentences", []):
            i, k = e["i"], e["field"]
            if k not in ("text", "vi"):
                raise ContentError("sentence field must be text or vi")
            _, s = sentences(d)[i]
            s[k] = str(e["value"])
            touched.add("text" if k == "text" else "translation")
        for e in patch.get("questions", []):
            q = d["questions"][e["i"]]
            if e["field"] in ("prompt", "explanation", "explanationVi"):
                q[e["field"]] = str(e["value"])
            elif e["field"] == "choice":
                q["choices"][e["j"]]["text"] = str(e["value"])
            elif e["field"] == "correct":
                for j, c in enumerate(q["choices"]):
                    c["correct"] = (j == e["j"]) if q["kind"] != "cloze" else True
            else:
                raise ContentError("unknown question field")
            touched.add("questions")
        for k, v in (patch.get("fields") or {}).items():
            if k not in EDITABLE:
                raise ContentError(f"field {k!r} is not editable here")
            d[k] = v
            touched.add("labels")
        for f in touched:
            d["reviews"][f] = {"status": "pending", "by": "", "on": "", "note": f"edited by {reviewer}; needs a new review"}
        save(root, d)
        return d


# ------------------------------------------------------------------ coverage and assembly

def coverage(root: Path) -> dict:
    out = {"languages": {}, "total": {"drafts": 0, "approved": 0}}
    for lang in LANGS:
        c = {"drafts": 0, "approved": 0, "in-review": 0, "pending": 0, "needs-correction": 0, "rejected": 0, "questions": 0, "topics": {}}
        for s in list_slugs(root, lang):
            d = load(root, lang, s)
            c["drafts"] += 1
            c[overall(d)] += 1
            c["questions"] += len(d["questions"])
            c["topics"][d["topic"]] = c["topics"].get(d["topic"], 0) + 1
        out["languages"][lang] = c
        out["total"]["drafts"] += c["drafts"]
        out["total"]["approved"] += c["approved"]
    return out


def load_all(root: Path) -> list:
    return [load(root, lang, s) for lang in LANGS for s in list_slugs(root, lang)]


def assemble(drafts: list, *, pack_id: str, pack_version: str, dictionary_ref: dict, preview: bool = False, today=None) -> tuple:
    """Build a reading-pack SPEC from drafts. Production: only drafts whose facets are all approved. preview=True: every non-rejected
    draft, in a fixture, non-redistributable pack whose review line says it is unreviewed. Returns (spec, included slugs, skipped {slug: reason})."""
    today = (today or datetime.date.today()).isoformat()
    topics, passages, included, skipped = {}, [], [], {}
    for d in drafts:
        slug = d["slug"]
        problems = validate(d)
        if problems:
            skipped[slug] = f"invalid: {problems[0]}"
            continue
        if preview:
            if overall(d) == "rejected":
                skipped[slug] = "rejected"
                continue
        elif not is_approved(d):
            skipped[slug] = f"not approved ({overall(d)})"
            continue
        if any("lexemeRef" not in v for v in d.get("vocab", [])):
            skipped[slug] = "a vocabulary reference is unresolved (run content-resolve and review the candidates)"
            continue
        rv = d["reviews"]
        who = "UNREVIEWED DRAFT (preview only)" if preview else rv["text"]["by"]
        on = today if preview else rv["text"]["on"]
        flat = [s for _, s in sentences(d)]
        topics.setdefault(d["topic"], {"slug": d["topic"], "language": d["language"], "titleEn": d.get("topicTitleEn") or d["topic"].replace("-", " ").title(),
                                       **({"titleZh": d["topicTitleZh"]} if d.get("topicTitleZh") else {})})
        ev_vocab = {"evidence": "reviewed", "reviewedBy": "UNREVIEWED DRAFT" if preview else rv["vocab"]["by"], "reviewedOn": today if preview else rv["vocab"]["on"]}
        ev_q = {"evidence": "reviewed", "reviewedBy": "UNREVIEWED DRAFT" if preview else rv["questions"]["by"], "reviewedOn": today if preview else rv["questions"]["on"]}
        ev_t = "reviewed"
        vocab = []
        for v in d.get("vocab", []):
            si = v.get("sentence")
            if si is None:
                si = next(i for i, s in enumerate(flat) if v["surface"] in s["text"])
            vocab.append({"sentence": si, "surface": v["surface"], "lexemeRef": v["lexemeRef"], **ev_vocab})
        passages.append({
            "slug": slug, "language": d["language"], "title": d["title"], "summary": d["summary"], "topic": d["topic"],
            **({"titleAlt": d["titleAlt"]} if d.get("titleAlt") else {}),
            "levelScale": d["levelScale"], "levelLabel": d["levelLabel"], "curationLabel": d["curationLabel"], "order": d.get("order", 0),
            "source": {"release": RELEASE_SLUG, "key": slug},
            "review": {"status": "approved", "by": who, "on": on},
            "paragraphs": [[{"text": s["text"], "translation": {"text": s["vi"], "lang": "vi", "evidence": ev_t}} for s in para] for para in d["paragraphs"]],
            "vocab": vocab,
            "questions": [{"kind": q["kind"], "prompt": q["prompt"], "explanation": q["explanation"], "choices": q["choices"],
                           **({"sentence": q["sentence"]} if q.get("sentence") is not None else {}), **ev_q} for q in d["questions"]],
        })
        included.append(slug)
    spec = {
        "packId": pack_id, "packVersion": pack_version, "fixture": preview, "redistributable": False,
        "dictionaryPack": dictionary_ref,
        "sourceReleases": [{
            "slug": RELEASE_SLUG, "version": "1", "url": None, "retrievedAt": today, "redistributable": False,
            "sha256": "0" * 63 + "1",
            "license": ("AI-ASSISTED ORIGINAL DRAFT, UNREVIEWED: preview for testing only" if preview
                        else "Original project content (release licence to be set by the project owner before distribution)"),
            "attribution": "Project original draft content (AI-assisted, see each passage's generation record)"}],
        "topics": list(topics.values()), "passages": passages,
    }
    return spec, included, skipped
