"""Phase 10 slice A/G: grammar drafts, review, grammar packs (grammar.sqlite).

Grammar is a separate pack kind (reading.sqlite v1 and audio.sqlite v1 are untouched; see docs/GRAMMAR.md). A concept has a stable id,
prerequisites, a curated level, a Vietnamese explanation, rules, positive/negative examples, common mistakes, exceptions, exercises, related
vocabulary (stable lexeme ids resolved against the dictionary pack) and related reading passages (stable passage ids).

Rules enforced by the builder AND the validator (packs are untrusted input):
  * production pack (fixture=false): every concept review 'approved' by a named person with a date. Unreviewed (AI-assisted, pending) is refused.
  * preview pack (fixture=true): may hold 'preview' (unreviewed) concepts for a labelled sideload onto a test device; the bundling gate refuses it.
  * levels are project-curated ("Foundation 1|2|3", scale grammar-curated); CEFR/TOEIC/TOCFL/TBCL/HSK wording is refused everywhere.
  * an approval records a hash of the content it covered; editing the content afterwards voids that approval (it reads as pending).
Draft files: curriculum/grammar/<lang>/<slug>.json, six review facets.
"""
import datetime
import hashlib
import json
import os
import re
import shutil
import sqlite3
import tempfile
import threading
import uuid
from pathlib import Path

from etl import content as ct
from etl import learning as L
from etl.hashing import sha256_file
from etl.identity import stable_id
from etl.pack import PackError, _is_int, _is_safe_name
from etl.sqlite_ro import connect_readonly

FORMAT_VERSION = 1
SCHEMA_VERSION = "1"
KIND = "grammar"
MANIFEST = "manifest.json"
DB_NAME = "grammar.sqlite"
GRAMMAR_SQL = L.ROOT / "data" / "schema" / "grammar.sql"
META_KEYS = {"schema_version", "pack_id", "pack_version", "fixture", "redistributable"}
MAX_DB_BYTES = 64 * 1024 * 1024
LANGS = ("en", "zh")
LEVELS = ("Foundation 1", "Foundation 2", "Foundation 3")
CURATION_LABEL = "Grammar (curated)"
FACETS = ("explanation", "examples", "exercises", "vocab", "labels", "source")
STATUSES = ("pending", "approved", "rejected", "needs-correction")
STAGES = ("guided", "recall", "application")
TYPES = ("mcq", "fill", "order", "error-id", "error-fix", "match", "transform", "construct")
GEN_METHODS = ("ai-assisted-original", "human-original")
MIN_EXERCISES = 5
_SLUG = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_KEY = re.compile(r"(en|zh)\.[a-z0-9]+(-[a-z0-9]+)*")
_EXKEY = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_NAME = re.compile(r"[A-Za-z0-9 ._@-]{1,40}")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_OFFICIAL = re.compile(r"\b(CEFR|TOEIC|TOCFL|TBCL|HSK|IELTS|TOEFL)\b", re.I)
_LEVELISH = re.compile(r"\b[ABC][12]\b")
_CJK = re.compile(r"[\u3400-\u9fff]")
# High-frequency characters that exist only in Simplified Chinese. A Traditional (Taiwan) draft must not contain them.
SIMPLIFIED_ONLY = set("们这个说对没吗还吧时点来会过东谁让为从后里开关门问间语读写听见觉请样现经动机电话车学习边进给应该处办务业与兴华国爱买卖网视题长发书么实应儿听")
_LOCK = threading.Lock()


class GrammarError(Exception):
    pass


def concept_id(key: str) -> str:
    return stable_id("grammar-concept", key)


def exercise_id(key: str, ex_key: str) -> str:
    return stable_id("grammar-exercise", key, ex_key)


def passage_ref(slug: str) -> str:
    return stable_id("reading-passage", slug)


# ---------------------------------------------------------------- exercise shapes (shared by drafts and packs)

def _str(v, lo=1, hi=400) -> bool:
    return isinstance(v, str) and lo <= len(v.strip()) and len(v) <= hi


def _strs(v, lo=1, hi=12) -> bool:
    return isinstance(v, list) and lo <= len(v) <= hi and all(_str(x) for x in v)


def _norm_key(s: str, lang: str) -> str:
    """Mirror of the app engine's normalisation, used only to detect duplicate/ambiguous answers when authoring."""
    import unicodedata
    s = unicodedata.normalize("NFKC", s).strip()
    if lang == "zh":
        return re.sub(r"[\s\u3000，。！？；：、「」『』（）,.!?;:'\"“”‘’…—\-]+", "", s)
    s = re.sub(r"\s+", " ", s.lower()).replace("’", "'").replace("‘", "'")
    return re.sub(r"[.,!?;:\"“”]+", "", s).strip()


def validate_exercise(ex: dict, lang: str, where: str) -> list:
    p = []
    if not isinstance(ex, dict):
        return [f"{where}: must be an object"]
    t = ex.get("type")
    if t not in TYPES:
        return [f"{where}: type must be one of {TYPES}"]
    if not (isinstance(ex.get("key"), str) and _EXKEY.fullmatch(ex["key"])):
        p.append(f"{where}: key must be lowercase words joined by hyphens")
    if ex.get("stage") not in STAGES:
        p.append(f"{where}: stage must be one of {STAGES}")
    if not _str(ex.get("prompt")):
        p.append(f"{where}: prompt is required")
    if not _str(ex.get("explanationVi"), hi=600):
        p.append(f"{where}: explanationVi is required (an answer explanation in Vietnamese)")
    if ex.get("promptVi") is not None and not _str(ex["promptVi"]):
        p.append(f"{where}: promptVi must be a non-empty string when present")
    sa = ex.get("selfAssess", False)
    if not isinstance(sa, bool):
        p.append(f"{where}: selfAssess must be true or false")
        sa = False
    if sa and t not in ("transform", "construct"):
        p.append(f"{where}: only transform and construct may be self-assessed (open-ended)")
    if t == "mcq":
        ch = ex.get("choices")
        if not (isinstance(ch, list) and 2 <= len(ch) <= 6 and all(isinstance(c, dict) and _str(c.get("text"), hi=200) and isinstance(c.get("correct"), bool) for c in ch)):
            p.append(f"{where}: choices must be 2-6 objects with text and correct")
        else:
            if sum(c["correct"] for c in ch) != 1:
                p.append(f"{where}: exactly one choice must be correct")
            if len({_norm_key(c["text"], lang) for c in ch}) != len(ch):
                p.append(f"{where}: two choices are the same after normalisation")
            for c in ch:
                if c.get("tag") is not None and not _EXKEY.fullmatch(str(c["tag"])):
                    p.append(f"{where}: a choice tag must be lowercase words joined by hyphens")
    elif t == "fill":
        if str(ex.get("prompt", "")).count("____") != 1:
            p.append(f"{where}: a fill prompt needs exactly one blank written as ____")
        if not _strs(ex.get("answers")):
            p.append(f"{where}: answers must list 1-12 accepted strings")
    elif t == "order":
        tk, an = ex.get("tokens"), ex.get("answers")
        if not _strs(tk, 3, 14):
            p.append(f"{where}: tokens must list 3-14 strings")
        elif not (isinstance(an, list) and 1 <= len(an) <= 12 and all(isinstance(a, list) and sorted(a) == sorted(tk) for a in an)):
            p.append(f"{where}: every accepted answer must be an ordering that uses exactly the given tokens")
    elif t == "error-id":
        tk, wr = ex.get("tokens"), ex.get("wrong")
        if not _strs(tk, 3, 20):
            p.append(f"{where}: tokens must list 3-20 strings")
        elif not (isinstance(wr, list) and wr and all(_is_int(i) and 0 <= i < len(tk) for i in wr) and len(set(wr)) == len(wr) and len(wr) < len(tk)):
            p.append(f"{where}: wrong must list the indices of the incorrect token(s)")
    elif t == "error-fix":
        if not _str(ex.get("sentence")):
            p.append(f"{where}: sentence (the incorrect one) is required")
        if not _strs(ex.get("answers")):
            p.append(f"{where}: answers must list 1-12 accepted corrections")
        elif _str(ex.get("sentence")) and _norm_key(ex["sentence"], lang) in {_norm_key(a, lang) for a in ex["answers"]}:
            p.append(f"{where}: the incorrect sentence is also listed as an accepted answer")
    elif t == "match":
        pr = ex.get("pairs")
        if not (isinstance(pr, list) and 3 <= len(pr) <= 6 and all(isinstance(x, dict) and _str(x.get("left"), hi=120) and _str(x.get("right"), hi=160) for x in pr)):
            p.append(f"{where}: pairs must be 3-6 objects with left and right")
        elif len({x["left"] for x in pr}) != len(pr) or len({x["right"] for x in pr}) != len(pr):
            p.append(f"{where}: left and right values must each be unique")
    elif t in ("transform", "construct"):
        if t == "transform" and not _str(ex.get("source")):
            p.append(f"{where}: source (the sentence to transform) is required")
        if t == "construct" and ex.get("words") is not None and not _strs(ex["words"], 1, 10):
            p.append(f"{where}: words must list 1-10 strings")
        key = "modelAnswers" if sa else "answers"
        if not _strs(ex.get(key)):
            p.append(f"{where}: {key} must list 1-12 strings" + (" (self-assessed exercises show model answers)" if sa else ""))
        if sa and not _str(ex.get("checklistVi"), hi=400):
            p.append(f"{where}: a self-assessed exercise needs checklistVi (what the learner should check)")
        if not sa and ex.get("modelAnswers") is not None:
            p.append(f"{where}: modelAnswers belongs to self-assessed exercises only")
    return p


def exercise_texts(ex: dict) -> list:
    """Every learner-facing target-language string of an exercise (used for the Simplified-character check)."""
    out = [ex.get("prompt", ""), ex.get("sentence", ""), ex.get("source", "")]
    out += [c.get("text", "") for c in ex.get("choices", [])]
    out += ex.get("tokens", []) + ex.get("words", []) + [x for a in ex.get("answers", []) if isinstance(a, str) for x in [a]]
    out += [t for a in ex.get("answers", []) if isinstance(a, list) for t in a]
    out += ex.get("modelAnswers", [])
    for pr in ex.get("pairs", []):
        out += [pr.get("left", ""), pr.get("right", "")]
    return [s for s in out if isinstance(s, str)]


# ---------------------------------------------------------------- drafts (curriculum/grammar/<lang>/<slug>.json)

def _dir(root: Path, lang: str) -> Path:
    if lang not in LANGS:
        raise GrammarError(f"unknown language {lang!r}")
    return Path(root) / "grammar" / lang


def list_slugs(root: Path, lang: str) -> list:
    d = _dir(root, lang)
    return sorted(p.stem for p in d.glob("*.json")) if d.exists() else []


def new_reviews() -> dict:
    return {f: {"status": "pending", "by": "", "on": "", "note": "", "hash": ""} for f in FACETS}


def facet_content(d: dict, facet: str):
    g = d.get
    return {"explanation": [g("title"), g("titleVi"), g("summaryVi"), g("objectives"), g("context"), g("pattern"), g("rules"), g("exceptions"), g("noteLocal")],
            "examples": [g("examples"), g("mistakes")], "exercises": g("exercises"),
            "vocab": [g("vocab"), g("passages")], "labels": [g("conceptKey"), g("levelLabel"), g("order"), g("prerequisites")],
            "source": [g("generation"), g("license"), g("attribution"), g("source")]}[facet]


def facet_hash(d: dict, facet: str) -> str:
    # lexemeRef is filled by `resolve` after authoring; approval covers the words and senses a person looked at, so refs are not hashed.
    c = json.loads(json.dumps(facet_content(d, facet)))
    if facet == "vocab" and isinstance(c[0], list):
        c[0] = [{k: v for k, v in x.items() if k != "lexemeRef"} for x in c[0] if isinstance(x, dict)]
    return hashlib.sha256(json.dumps(c, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def facet_status(d: dict, facet: str) -> str:
    """The effective status: an approval whose content hash no longer matches reads as pending (edited after review)."""
    r = d["reviews"][facet]
    if r["status"] == "approved" and r.get("hash") != facet_hash(d, facet):
        return "pending"
    return r["status"]


def overall(d: dict) -> str:
    st = [facet_status(d, f) for f in FACETS]
    if all(s == "approved" for s in st):
        return "approved"
    if "rejected" in st:
        return "rejected"
    if "needs-correction" in st:
        return "needs-correction"
    return "in-review" if "approved" in st else "pending"


def is_approved(d: dict) -> bool:
    return overall(d) == "approved"


TOP_KEYS = {"slug", "language", "conceptKey", "title", "titleVi", "order", "levelScale", "levelLabel", "curationLabel", "prerequisites", "objectives",
            "summaryVi", "pattern", "context", "rules", "exceptions", "noteLocal", "examples", "mistakes", "exercises", "vocab", "passages",
            "estMinutes", "generation", "source", "license", "attribution", "reviews"}


def _all_text(d: dict):
    def walk(x):
        if isinstance(x, str):
            yield x
        elif isinstance(x, dict):
            for k, v in x.items():
                if k not in ("reviews", "lexemeRef"):
                    yield from walk(v)
        elif isinstance(x, list):
            for v in x:
                yield from walk(v)
    yield from walk({k: v for k, v in d.items() if k != "reviews"})


def validate_draft(d: dict) -> list:
    p = []
    if not isinstance(d, dict):
        return ["draft must be an object"]
    extra = sorted(set(d) - TOP_KEYS)
    if extra:
        p.append(f"unknown field(s): {', '.join(extra)}")
    if not (isinstance(d.get("slug"), str) and _SLUG.fullmatch(d["slug"])):
        p.append("slug must be lowercase words joined by hyphens")
    lang = d.get("language")
    if lang not in LANGS:
        p.append("language must be en or zh")
        return p
    k = d.get("conceptKey")
    if not (isinstance(k, str) and _KEY.fullmatch(k) and k.startswith(lang + ".")):
        p.append(f"conceptKey must look like '{lang}.some-concept'")
    for f in ("title", "titleVi", "summaryVi", "pattern", "source", "license", "attribution"):
        if not _str(d.get(f), hi=600):
            p.append(f"{f} is required")
    if d.get("levelScale") != "grammar-curated" or d.get("levelLabel") not in LEVELS or d.get("curationLabel") != CURATION_LABEL:
        p.append(f"levelScale 'grammar-curated', levelLabel one of {LEVELS}, curationLabel '{CURATION_LABEL}' (never an official scale)")
    if not (_is_int(d.get("order")) and d["order"] >= 0):
        p.append("order must be a non-negative integer")
    if not (_is_int(d.get("estMinutes")) and 1 <= d["estMinutes"] <= 30):
        p.append("estMinutes must be 1-30")
    pre = d.get("prerequisites")
    if not (isinstance(pre, list) and all(isinstance(x, str) and _KEY.fullmatch(x) and x.startswith(lang + ".") and x != d.get("conceptKey") for x in pre) and len(set(pre)) == len(pre)):
        p.append("prerequisites must list other conceptKeys of the same language (may be empty)")
    ob = d.get("objectives")
    if not _strs(ob, 1, 4):
        p.append("objectives must list 1-4 Vietnamese learning objectives")
    c = d.get("context")
    if not (isinstance(c, dict) and _str(c.get("text")) and _str(c.get("vi"))):
        p.append("context must be {text, vi}: a short real-life situation that shows the pattern")
    rl = d.get("rules")
    if not (isinstance(rl, list) and 1 <= len(rl) <= 6 and all(isinstance(r, dict) and _str(r.get("vi"), hi=500) and (r.get("pattern") is None or _str(r["pattern"])) for r in rl)):
        p.append("rules must be 1-6 objects with a Vietnamese 'vi' (and optional 'pattern')")
    ex = d.get("exceptions", [])
    if not (isinstance(ex, list) and all(isinstance(r, dict) and _str(r.get("vi"), hi=500) and (r.get("example") is None or _str(r["example"])) for r in ex)):
        p.append("exceptions must be objects with 'vi' (and optional 'example')")
    if d.get("noteLocal") is not None and not _str(d["noteLocal"], hi=600):
        p.append("noteLocal must be a non-empty string when present")
    exs = d.get("examples")
    if not (isinstance(exs, list) and len(exs) >= 3 and all(isinstance(e, dict) and _str(e.get("text")) and _str(e.get("vi")) and e.get("polarity") in ("positive", "negative")
                                                          and (e.get("noteVi") is None or _str(e["noteVi"])) for e in exs)):
        p.append("examples must be at least 3 objects with text, vi and polarity positive|negative")
    elif not any(e["polarity"] == "positive" for e in exs):
        p.append("examples needs at least one positive example")
    ms = d.get("mistakes")
    if not (isinstance(ms, list) and len(ms) >= 1 and all(isinstance(m, dict) and _str(m.get("wrong")) and _str(m.get("right")) and _str(m.get("whyVi"), hi=500)
                                                          and isinstance(m.get("tag"), str) and _EXKEY.fullmatch(m["tag"]) for m in ms)):
        p.append("mistakes must be at least 1 object with wrong, right, whyVi and a tag")
    elif any(_norm_key(m["wrong"], lang) == _norm_key(m["right"], lang) for m in ms):
        p.append("a mistake's wrong and right forms are the same")
    exr = d.get("exercises")
    if not (isinstance(exr, list) and len(exr) >= MIN_EXERCISES):
        p.append(f"at least {MIN_EXERCISES} exercises are required")
    else:
        keys = set()
        for i, e in enumerate(exr):
            p += validate_exercise(e, lang, f"exercises[{i}]")
            if isinstance(e, dict):
                if e.get("key") in keys:
                    p.append(f"exercises[{i}]: duplicate key {e.get('key')!r}")
                keys.add(e.get("key"))
        st = {e.get("stage") for e in exr if isinstance(e, dict)}
        if not set(STAGES) <= st:
            p.append(f"exercises must cover all three stages {STAGES}")
        if len({e.get("type") for e in exr if isinstance(e, dict)}) < 3:
            p.append("exercises must use at least 3 different types")
    vc = d.get("vocab", [])
    if not (isinstance(vc, list) and all(isinstance(v, dict) and _str(v.get("surface"), hi=60) and _str(v.get("headword"), hi=60) for v in vc)):
        p.append("vocab must be objects with surface and headword (lexemeRef is filled by `grammar resolve`)")
    ps = d.get("passages", [])
    if not (isinstance(ps, list) and all(isinstance(x, str) and _SLUG.fullmatch(x) for x in ps)):
        p.append("passages must list reading passage slugs")
    g = d.get("generation")
    if not (isinstance(g, dict) and g.get("method") in GEN_METHODS and _str(g.get("note"), hi=600) and _DATE.fullmatch(str(g.get("date", "")))):
        p.append(f"generation must be {{method in {GEN_METHODS}, date, note}} (how the draft was made)")
    rv = d.get("reviews")
    if not (isinstance(rv, dict) and set(rv) == set(FACETS)):
        p.append(f"reviews must have exactly {FACETS}")
    else:
        for f in FACETS:
            r = rv[f]
            if not (isinstance(r, dict) and r.get("status") in STATUSES):
                p.append(f"reviews.{f}.status must be one of {STATUSES}")
            elif r["status"] == "approved" and not (_NAME.fullmatch(r.get("by", "")) and _DATE.fullmatch(r.get("on", "")) and len(r.get("hash", "")) == 64):
                p.append(f"reviews.{f}: approved needs a reviewer name, a date and a content hash")
    # Language rules over every learner-facing string.
    for s in _all_text(d):
        if _OFFICIAL.search(s):
            p.append(f"official-level wording is not allowed (found {_OFFICIAL.search(s).group(0)!r}); levels are curated labels")
            break
    if isinstance(d.get("levelLabel"), str) and _LEVELISH.search(d["levelLabel"]):
        p.append("levelLabel looks like an official CEFR band")
    if lang == "zh":
        if not _str(d.get("noteLocal"), hi=600):
            p.append("a Chinese lesson needs noteLocal: a Taiwan-oriented usage note (Vietnamese)")
        target = [e.get("text", "") for e in (exs if isinstance(exs, list) else []) if isinstance(e, dict)]
        target += [m.get(k, "") for m in (ms if isinstance(ms, list) else []) if isinstance(m, dict) for k in ("wrong", "right")]
        target += [(c or {}).get("text", "") if isinstance(c, dict) else ""] + [d.get("pattern", "")]
        for e in (exr if isinstance(exr, list) else []):
            if isinstance(e, dict):
                target += exercise_texts(e)
        bad = sorted({ch for s in target if isinstance(s, str) for ch in s if ch in SIMPLIFIED_ONLY})
        if bad:
            p.append(f"Simplified-only character(s) in Traditional (Taiwan) content: {''.join(bad)}")
        if not any(_CJK.search(s) for s in target if isinstance(s, str)):
            p.append("a Chinese lesson needs Chinese example text")
    return p


def validate_set(drafts: list) -> list:
    """Cross-draft rules: unique keys and slugs, prerequisites exist in the same language, no cycles, reading passages are real drafts."""
    p = []
    keys, slugs = {}, {}
    for d in drafts:
        k, s = d.get("conceptKey"), d.get("slug")
        if k in keys:
            p.append(f"duplicate conceptKey {k}")
        if s in slugs:
            p.append(f"duplicate slug {s}")
        keys[k], slugs[s] = d, d
    for d in drafts:
        for r in d.get("prerequisites", []):
            if r not in keys:
                p.append(f"{d['conceptKey']}: prerequisite {r} does not exist")
    # cycle check (iterative DFS)
    color = {}
    for start in keys:
        stack = [(start, iter(keys[start].get("prerequisites", [])))]
        color[start] = 1
        while stack:
            node, it = stack[-1]
            nxt = next(it, None)
            if nxt is None:
                color[node] = 2
                stack.pop()
            elif nxt in keys:
                if color.get(nxt) == 1:
                    p.append(f"prerequisite cycle through {nxt}")
                elif color.get(nxt) is None:
                    color[nxt] = 1
                    stack.append((nxt, iter(keys[nxt].get("prerequisites", []))))
    return p


def load(root: Path, lang: str, slug: str) -> dict:
    p = _dir(root, lang) / f"{slug}.json"
    if not _SLUG.fullmatch(slug) or not p.exists():
        raise GrammarError(f"no such grammar draft {lang}/{slug}")
    return json.loads(p.read_text(encoding="utf-8"))


def load_all(root: Path) -> list:
    return [load(root, lang, s) for lang in LANGS for s in list_slugs(root, lang)]


def save(root: Path, d: dict) -> None:
    probs = validate_draft(d)
    if probs:
        raise GrammarError(f"{d.get('slug')}: {probs[0]}")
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


def apply_facet(root: Path, lang: str, slug: str, facet: str, decision: str, reviewer: str, note: str = "", today=None) -> dict:
    if facet not in FACETS:
        raise GrammarError(f"facet must be one of {FACETS}")
    if decision not in STATUSES:
        raise GrammarError(f"decision must be one of {STATUSES}")
    if decision != "pending" and not _NAME.fullmatch(reviewer or ""):
        raise GrammarError("enter your name to record a decision")
    if len(note) > 300 or "\n" in note or "\r" in note:
        raise GrammarError("note must be a single line of at most 300 characters")
    with _LOCK:
        d = load(root, lang, slug)
        if decision == "approved" and facet == "vocab" and any(not v.get("lexemeRef") for v in d.get("vocab", [])):
            raise GrammarError("vocab: every word must be resolved to a dictionary entry before it can be approved")
        d["reviews"][facet] = {"status": decision, "by": "" if decision == "pending" else reviewer,
                               "on": "" if decision == "pending" else (today or datetime.date.today()).isoformat(), "note": note,
                               "hash": facet_hash(d, facet) if decision == "approved" else ""}
        save(root, d)
        return d


def resolve(d: dict, dictionary_dir: Path) -> list:
    """Fill vocab lexemeRef from the dictionary pack exactly like reading drafts (never guesses an ambiguous word)."""
    return ct.resolve({"language": d["language"], "vocab": d.setdefault("vocab", [])}, dictionary_dir) if d.get("vocab") else []


def check_refs(d: dict, dictionary_dir: Path) -> list:
    return ct.check_refs({"language": d["language"], "vocab": d.get("vocab", [])}, dictionary_dir) if d.get("vocab") else []


def coverage(root: Path) -> dict:
    out = {}
    for lang in LANGS:
        c = {"drafts": 0, "approved": 0, "pending": 0, "other": 0, "exercises": 0}
        for s in list_slugs(root, lang):
            d = load(root, lang, s)
            o = overall(d)
            c["drafts"] += 1
            c["exercises"] += len(d.get("exercises", []))
            c["approved" if o == "approved" else "pending" if o == "pending" else "other"] += 1
        out[lang] = c
    return out


# ---------------------------------------------------------------- pack build / validate

def create_grammar_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool, redistributable: bool) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(GRAMMAR_SQL.read_text(encoding="utf-8"))
        conn.execute("PRAGMA foreign_keys=ON")
        with conn:
            conn.executemany("INSERT INTO gr_meta(key,value) VALUES(?,?)", [
                ("schema_version", SCHEMA_VERSION), ("pack_id", pack_id), ("pack_version", pack_version),
                ("fixture", L._bool(fixture)), ("redistributable", L._bool(redistributable))])
    except Exception:
        conn.close()
        raise
    return conn


def _concept_rules(status: str, by, on, where: str, fixture: bool) -> None:
    if status == "preview" and not fixture:
        raise PackError(f"{where}: unreviewed grammar is refused in a production pack")
    if status == "approved" and not (by and _DATE.fullmatch(on or "")):
        raise PackError(f"{where}: approved grammar needs a reviewer name and date")


def write_drafts(con: sqlite3.Connection, drafts: list, *, fixture: bool, redistributable: bool, passages: set | None) -> int:
    ids = {}
    for d in drafts:
        ids[d["conceptKey"]] = concept_id(d["conceptKey"])
    n = 0
    for d in drafts:
        where = d["conceptKey"]
        approved = is_approved(d)
        if not approved and not fixture:
            raise PackError(f"{where}: not fully approved; a production pack holds approved concepts only")
        if redistributable and not d.get("redistributable", False):
            raise PackError(f"{where}: redistributable pack holds a concept that is not redistributable")
        rv = d["reviews"]["explanation"]
        by, on = (rv.get("by"), rv.get("on")) if approved else (None, None)
        if approved:  # the latest of the six approvals names the review that completed it
            on = max(d["reviews"][f]["on"] for f in FACETS)
            by = d["reviews"][max(FACETS, key=lambda f: d["reviews"][f]["on"])]["by"]
        _concept_rules("approved" if approved else "preview", by, on, where, fixture)
        cid = ids[where]
        row = {"id": cid, "concept_key": where, "slug": d["slug"], "language_code": d["language"], "title": d["title"], "title_vi": d["titleVi"],
               "level_scale": d["levelScale"], "level_label": d["levelLabel"], "curation_label": d["curationLabel"], "order_no": d["order"],
               "summary_vi": d["summaryVi"], "pattern": d["pattern"], "context_text": d["context"]["text"], "context_vi": d["context"]["vi"],
               "objectives_json": json.dumps(d["objectives"], ensure_ascii=False), "rules_json": json.dumps(d["rules"], ensure_ascii=False),
               "exceptions_json": json.dumps(d.get("exceptions", []), ensure_ascii=False), "note_local": d.get("noteLocal"), "est_minutes": d["estMinutes"],
               "source": d["source"], "license": d["license"], "attribution": d["attribution"], "generation_method": d["generation"]["method"],
               "redistributable": 1 if d.get("redistributable") else 0, "review_status": "approved" if approved else "preview", "reviewed_by": by, "reviewed_on": on}
        con.execute(f"INSERT INTO concept({','.join(row)}) VALUES({','.join('?' * len(row))})", list(row.values()))
        for i, e in enumerate(d["examples"]):
            con.execute("INSERT INTO example VALUES(?,?,?,?,?,?)", (cid, i, e["text"], e["vi"], e["polarity"], e.get("noteVi")))
        for i, m in enumerate(d["mistakes"]):
            con.execute("INSERT INTO mistake VALUES(?,?,?,?,?,?)", (cid, i, m["wrong"], m["right"], m["whyVi"], m["tag"]))
        for i, e in enumerate(d["exercises"]):
            body = {k: v for k, v in e.items() if k not in ("key", "type", "stage", "prompt", "promptVi", "explanationVi", "selfAssess")}
            con.execute("INSERT INTO exercise VALUES(?,?,?,?,?,?,?,?,?,?,?)", (
                exercise_id(where, e["key"]), cid, i, e["key"], e["type"], e["stage"], e["prompt"], e.get("promptVi"),
                json.dumps(body, ensure_ascii=False, sort_keys=True), e["explanationVi"], 1 if e.get("selfAssess") else 0))
        for i, v in enumerate(d.get("vocab", [])):
            if not v.get("lexemeRef"):
                raise PackError(f"{where}: vocab {v['surface']!r} is not resolved to a dictionary entry")
            con.execute("INSERT INTO concept_vocab VALUES(?,?,?,?)", (cid, i, v["surface"], v["lexemeRef"]))
        for slug in d.get("passages", []):
            ref = passage_ref(slug)
            if passages is not None and ref not in passages:
                raise PackError(f"{where}: passage {slug!r} is not in the reading pack")
            con.execute("INSERT INTO concept_passage VALUES(?,?)", (cid, ref))
        n += 1
    for d in drafts:
        for r in d.get("prerequisites", []):
            con.execute("INSERT INTO prerequisite VALUES(?,?)", (ids[d["conceptKey"]], ids[r]))
    return n


def _reading_passages(reading_pack_dir: Path | None) -> set | None:
    if reading_pack_dir is None:
        return None
    rd = connect_readonly(Path(reading_pack_dir) / "reading.sqlite")
    try:
        return {r[0] for r in rd.execute("SELECT id FROM passage")}
    finally:
        rd.close()


def build_grammar_pack(store_root: Path, drafts: list, *, pack_id: str, pack_version: str, fixture: bool, redistributable: bool = False,
                       dictionary_ref: dict, reading_ref: dict | None = None, reading_pack_dir: Path | None = None,
                       dictionary_dir: Path | None = None) -> Path:
    for label, value in (("packId", pack_id), ("packVersion", pack_version)):
        if not _is_safe_name(value):
            raise PackError(f"unsafe {label}: {value!r}")
    if not drafts:
        raise PackError("a grammar pack needs at least one concept")
    probs = validate_set(drafts)
    for d in drafts:
        probs += validate_draft(d)
    if probs:
        raise PackError(f"drafts are not valid: {probs[0]}")
    store_root = Path(store_root)
    target = store_root / pack_id / pack_version
    if target.exists() or target.is_symlink():
        raise PackError(f"target pack already exists: {target}")
    tmp = store_root / f".tmp-{uuid.uuid4().hex}"
    made_pack_dir = False
    try:
        tmp.mkdir(parents=True)
        db = tmp / DB_NAME
        con = create_grammar_db(db, pack_id=pack_id, pack_version=pack_version, fixture=fixture, redistributable=redistributable)
        try:
            with con:
                write_drafts(con, sorted(drafts, key=lambda x: (x["language"], x["order"], x["slug"])), fixture=fixture, redistributable=redistributable,
                             passages=_reading_passages(reading_pack_dir))
            langs = sorted({r[0] for r in con.execute("SELECT DISTINCT language_code FROM concept")})
        finally:
            con.close()
        manifest = {"formatVersion": FORMAT_VERSION, "packKind": KIND, "schemaVersion": int(SCHEMA_VERSION), "packId": pack_id, "packVersion": pack_version,
                    "languages": langs, "fixture": fixture, "redistributable": redistributable,
                    "dictionaryPack": {"packId": dictionary_ref["packId"], "minPackVersion": dictionary_ref["minPackVersion"]},
                    "readingPack": ({"packId": reading_ref["packId"], "minPackVersion": reading_ref["minPackVersion"]} if reading_ref else None),
                    "artifacts": [{"path": DB_NAME, "sha256": sha256_file(db), "bytes": db.stat().st_size}]}
        (tmp / MANIFEST).write_text(json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        validate_grammar_pack(tmp, dictionary_dir=dictionary_dir, reading_pack_dir=reading_pack_dir)
        parent = store_root / pack_id
        if not parent.exists():
            parent.mkdir()
            made_pack_dir = True
        os.rename(tmp, target)
        return target
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        if made_pack_dir:
            try:
                (store_root / pack_id).rmdir()
            except OSError:
                pass
        raise


def _reference_schema() -> list:
    ref = sqlite3.connect(":memory:")
    try:
        ref.executescript(GRAMMAR_SQL.read_text(encoding="utf-8"))
        return sorted(ref.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
    finally:
        ref.close()


def _load_manifest(pack_dir: Path) -> dict:
    f = pack_dir / MANIFEST
    if os.path.islink(f) or not f.is_file() or f.stat().st_size > 65536:
        raise PackError("manifest.json missing, a link, or too large")
    try:
        m = json.loads(f.read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError) as e:
        raise PackError(f"manifest.json is not valid JSON: {e}") from None
    if not isinstance(m, dict):
        raise PackError("manifest.json must be an object")
    return m


def _ref_ok(r) -> bool:
    return isinstance(r, dict) and isinstance(r.get("packId"), str) and isinstance(r.get("minPackVersion"), str)


def _check_manifest(m: dict) -> None:
    keys = {"formatVersion", "packKind", "schemaVersion", "packId", "packVersion", "languages", "fixture", "redistributable", "dictionaryPack", "readingPack", "artifacts"}
    if set(m) != keys:
        raise PackError(f"manifest keys must be exactly {sorted(keys)}")
    if m["packKind"] != KIND:
        raise PackError(f"not a grammar pack: packKind={m['packKind']!r}")
    if not _is_int(m["formatVersion"]) or m["formatVersion"] != FORMAT_VERSION:
        raise PackError(f"unsupported formatVersion: {m['formatVersion']!r}")
    if not _is_int(m["schemaVersion"]) or str(m["schemaVersion"]) != SCHEMA_VERSION:
        raise PackError(f"unsupported schemaVersion: {m['schemaVersion']!r}")
    for k in ("packId", "packVersion"):
        if not _is_safe_name(m[k]):
            raise PackError(f"{k} must be a safe name: {m[k]!r}")
    if not isinstance(m["fixture"], bool) or not isinstance(m["redistributable"], bool):
        raise PackError("fixture and redistributable must be booleans")
    if not (isinstance(m["languages"], list) and m["languages"] and all(x in LANGS for x in m["languages"])):
        raise PackError("languages must list en and/or zh")
    if not _ref_ok(m["dictionaryPack"]) or not (m["readingPack"] is None or _ref_ok(m["readingPack"])):
        raise PackError("dictionaryPack must be {packId, minPackVersion}; readingPack the same or null")
    a = m["artifacts"]
    if not (isinstance(a, list) and len(a) == 1 and isinstance(a[0], dict) and a[0].get("path") == DB_NAME
            and isinstance(a[0].get("sha256"), str) and _is_int(a[0].get("bytes"))):
        raise PackError(f"a grammar pack has exactly one artifact {{path: {DB_NAME!r}, sha256, bytes}}")


def validate_grammar_pack(pack_dir: Path, *, dictionary_dir: Path | None = None, reading_pack_dir: Path | None = None, require_real: bool = False) -> dict:
    pack_dir = Path(pack_dir)
    if not pack_dir.is_dir() or os.path.islink(pack_dir):
        raise PackError(f"not a pack directory: {pack_dir}")
    m = _load_manifest(pack_dir)
    _check_manifest(m)
    if require_real and m["fixture"]:
        raise PackError("fixture pack refused (require_real)")
    path = pack_dir / DB_NAME
    if sorted(p.name for p in pack_dir.iterdir()) != sorted([DB_NAME, MANIFEST]) or os.path.islink(path) or not path.is_file():
        raise PackError("a grammar pack directory holds exactly manifest.json and grammar.sqlite")
    size = path.stat().st_size
    if size > MAX_DB_BYTES:
        raise PackError(f"database larger than {MAX_DB_BYTES} bytes")
    a = m["artifacts"][0]
    if size != a["bytes"]:
        raise PackError(f"size mismatch for {DB_NAME}")
    if sha256_file(path) != a["sha256"]:
        raise PackError(f"hash mismatch for {DB_NAME}")
    try:
        con = connect_readonly(path)
    except sqlite3.Error as e:
        raise PackError(f"cannot open database: {e}") from None
    try:
        try:
            if con.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise PackError("integrity_check failed")
            if con.execute("PRAGMA foreign_key_check").fetchall():
                raise PackError("foreign key violations")
            got = sorted(con.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
        except sqlite3.DatabaseError as e:
            raise PackError(f"not a valid SQLite database: {e}") from None
        if got != _reference_schema():
            raise PackError("database schema does not match data/schema/grammar.sql")
        meta = dict(con.execute("SELECT key,value FROM gr_meta").fetchall())
        expect = {"schema_version": SCHEMA_VERSION, "pack_id": m["packId"], "pack_version": m["packVersion"],
                  "fixture": L._bool(m["fixture"]), "redistributable": L._bool(m["redistributable"])}
        if set(meta) != META_KEYS or meta != expect:
            raise PackError("gr_meta does not match the manifest")
        report = _check_content(con, m)
        if reading_pack_dir is not None:
            passages = _reading_passages(reading_pack_dir)
            bad = [r[0] for r in con.execute("SELECT passage_ref FROM concept_passage") if r[0] not in passages]
            if bad:
                raise PackError(f"{len(bad)} related passage(s) are not in the reading pack")
            report["passageRefs"] = "checked"
        if dictionary_dir is not None:
            dc = connect_readonly(Path(dictionary_dir) / "content.sqlite")
            try:
                have = {r[0] for r in dc.execute("SELECT id FROM lexeme")}
            finally:
                dc.close()
            bad = [r[0] for r in con.execute("SELECT lexeme_ref FROM concept_vocab") if r[0] not in have]
            if bad:
                raise PackError(f"{len(bad)} related word(s) are not in the dictionary pack")
            report["vocabRefs"] = "checked"
        return report
    finally:
        con.close()


def _check_content(con: sqlite3.Connection, m: dict) -> dict:
    rows = con.execute("SELECT id,concept_key,language_code,review_status,reviewed_by,reviewed_on,level_label,objectives_json,rules_json,exceptions_json,pattern,title,summary_vi FROM concept").fetchall()
    if not rows:
        raise PackError("a grammar pack needs at least one concept")
    langs, ids = set(), {}
    for (cid, key, lang, status, by, on, level, ob, rl, ex, pat, title, summ) in rows:
        where = f"concept {key}"
        if cid != concept_id(key) or not _KEY.fullmatch(key) or not key.startswith(lang + "."):
            raise PackError(f"{where}: id or key does not follow the stable-id rule")
        _concept_rules(status, by, on, where, m["fixture"])
        for name, raw in (("objectives", ob), ("rules", rl), ("exceptions", ex)):
            try:
                if not isinstance(json.loads(raw), list):
                    raise ValueError
            except ValueError:
                raise PackError(f"{where}: {name}_json is not a JSON list") from None
        if any(_OFFICIAL.search(s or "") for s in (level, pat, title, summ)):
            raise PackError(f"{where}: official-level wording is not allowed")
        langs.add(lang)
        ids[cid] = key
    if sorted(langs) != sorted(m["languages"]):
        raise PackError("manifest languages do not match the concepts")
    n_ex = 0
    for cid, key, ord_, t, stage, prompt, pvi, dj, ev, sa in con.execute("SELECT c.id,c.concept_key,e.ord,e.type,e.stage,e.prompt,e.prompt_vi,e.data_json,e.explanation_vi,e.self_assess FROM exercise e JOIN concept c ON c.id=e.concept_id"):
        lang = key.split(".")[0]
        try:
            body = json.loads(dj)
        except ValueError:
            raise PackError(f"{key} exercise {ord_}: data_json is not JSON") from None
        ex = dict(body, key=con.execute("SELECT ex_key FROM exercise WHERE concept_id=? AND ord=?", (cid, ord_)).fetchone()[0], type=t, stage=stage, prompt=prompt, explanationVi=ev)
        if pvi:
            ex["promptVi"] = pvi
        if sa:
            ex["selfAssess"] = True
        probs = validate_exercise(ex, lang, f"{key} exercise {ord_}")
        if probs:
            raise PackError(probs[0])
        n_ex += 1
    # prerequisites stay inside the pack, in the same language, and acyclic
    graph = {}
    for a, b in con.execute("SELECT concept_id, requires_id FROM prerequisite"):
        if ids[a].split(".")[0] != ids[b].split(".")[0]:
            raise PackError(f"{ids[a]}: prerequisite {ids[b]} is in another language")
        graph.setdefault(a, []).append(b)
    seen, done = set(), set()

    def visit(n):
        if n in done:
            return
        if n in seen:
            raise PackError(f"prerequisite cycle through {ids[n]}")
        seen.add(n)
        for x in graph.get(n, []):
            visit(x)
        done.add(n)
    for n in list(graph):
        visit(n)
    return {"concepts": len(rows), "exercises": n_ex, "languages": sorted(langs), "fixture": m["fixture"]}


def assemble(root: Path, *, preview: bool = False) -> tuple:
    """Drafts for build_grammar_pack. Production: fully approved drafts only. preview=True: every valid draft, labelled as a fixture."""
    drafts, included, skipped = [], [], []
    for d in load_all(root):
        tag = f"{d['language']}/{d['slug']}"
        if validate_draft(d):
            skipped.append(f"{tag} (invalid)")
        elif not preview and not is_approved(d):
            skipped.append(tag)
        else:
            drafts.append(d)
            included.append(tag)
    # Keep prerequisites self-contained: a production pack drops a concept whose prerequisite was not included.
    keys = {d["conceptKey"] for d in drafts}
    while True:
        drop = [d for d in drafts if any(r not in keys for r in d.get("prerequisites", []))]
        if not drop:
            break
        for d in drop:
            drafts.remove(d)
            keys.discard(d["conceptKey"])
            skipped.append(f"{d['language']}/{d['slug']} (prerequisite not in pack)")
            included.remove(f"{d['language']}/{d['slug']}")
    return drafts, included, skipped
