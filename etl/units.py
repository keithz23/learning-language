"""Phase 11 slice A/G: curriculum drafts (goal > path > level > unit > lesson > activity + assessment), review, and curriculum packs (curriculum.sqlite).

A curriculum pack holds STRUCTURE only. It references, by stable id, content owned by other packs and never copies it:
  grammar concepts/exercises (grammar pack), passages (reading pack; listening and dictation use the same passage id, audio is found by passage id),
  words (dictionary lexeme ids). Rules enforced by the builder AND the validator (packs are untrusted input):
  * production pack (fixture=false): every unit 'approved' on all seven facets by a named person with a date; references must resolve.
  * preview pack (fixture=true): may hold unreviewed 'preview' units for a labelled sideload; the bundling gate refuses it.
  * levels are project-curated ("Foundation 1|2|3"); CEFR/TOEIC/TOCFL/TBCL/HSK/IELTS/TOEFL wording is refused everywhere.
  * an approval stores a hash of the content it covered; editing afterwards voids it. Structural validation is NOT linguistic or pedagogical approval.
Draft files: curriculum/paths/<lang>/<slug>.json (one unit each, with its goal/path/level, lessons, activities, assessment).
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
from etl import grammar as gram
from etl import learning as L
from etl.hashing import sha256_file
from etl.identity import stable_id
from etl.pack import PackError, _is_int, _is_safe_name
from etl.sqlite_ro import connect_readonly

FORMAT_VERSION = 1
SCHEMA_VERSION = "1"
KIND = "curriculum"
MANIFEST = "manifest.json"
DB_NAME = "curriculum.sqlite"
CURRICULUM_SQL = L.ROOT / "data" / "schema" / "curriculum.sql"
META_KEYS = {"schema_version", "pack_id", "pack_version", "fixture", "redistributable"}
MAX_DB_BYTES = 64 * 1024 * 1024
LANGS = ("en", "zh")
LEVELS = gram.LEVELS
FACETS = ("objectives", "sequence", "activities", "vocab", "assessment", "local", "source")
STATUSES = gram.STATUSES
KINDS = ("vocab", "grammar", "reading", "listening", "dictation", "speaking", "writing")
PASSAGE_KINDS = ("reading", "listening", "dictation")
GEN_METHODS = gram.GEN_METHODS
_LOCK = threading.Lock()
_SLUG, _NAME, _DATE, _OFFICIAL, _LEVELISH, _CJK = gram._SLUG, gram._NAME, gram._DATE, gram._OFFICIAL, gram._LEVELISH, gram._CJK
_KEY = re.compile(r"(en|zh)\.[a-z0-9]+(-[a-z0-9]+)*")
_PART = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_str, _strs = gram._str, gram._strs


class CurriculumError(Exception):
    pass


def unit_id(key): return stable_id("curriculum-unit", key)
def goal_id(key): return stable_id("curriculum-goal", key)
def path_id(key): return stable_id("curriculum-path", key)
def level_id(key): return stable_id("curriculum-level", key)
def lesson_id(ukey, lkey): return stable_id("curriculum-lesson", ukey, lkey)
def activity_id(ukey, lkey, akey): return stable_id("curriculum-activity", ukey, lkey, akey)


# ---------------------------------------------------------------- drafts
def _dir(root: Path, lang: str) -> Path:
    if lang not in LANGS:
        raise CurriculumError(f"unknown language {lang!r}")
    return Path(root) / "paths" / lang


def list_slugs(root: Path, lang: str) -> list:
    d = _dir(root, lang)
    return sorted(p.stem for p in d.glob("*.json")) if d.exists() else []


def new_reviews() -> dict:
    return {f: {"status": "pending", "by": "", "on": "", "note": "", "hash": ""} for f in FACETS}


def words(d: dict) -> list:
    """Every vocabulary word of a unit (the same dict objects, so `resolve` can fill lexemeRef in place)."""
    return [w for l in d.get("lessons", []) if isinstance(l, dict) for a in l.get("activities", []) if isinstance(a, dict) and a.get("kind") == "vocab" for w in a.get("words", []) if isinstance(w, dict)]


def _strip_words(lessons):
    out = json.loads(json.dumps(lessons))
    for l in out if isinstance(out, list) else []:
        for a in l.get("activities", []) if isinstance(l, dict) else []:
            if isinstance(a, dict):
                a.pop("words", None)
    return out


def facet_content(d: dict, facet: str):
    g = d.get
    return {"objectives": [g("title"), g("titleVi"), g("objectives")],
            "sequence": [g("unitKey"), g("order"), g("goal"), g("path"), g("level"), g("prerequisites")],
            "activities": _strip_words(g("lessons")),
            "vocab": [[{k: v for k, v in w.items() if k != "lexemeRef"} for w in words(d)]],
            "assessment": g("assessment"),
            "local": [g("noteLocal"), g("language")],
            "source": [g("generation"), g("license"), g("attribution"), g("source")]}[facet]


def facet_hash(d: dict, facet: str) -> str:
    return hashlib.sha256(json.dumps(facet_content(d, facet), sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def facet_status(d: dict, facet: str) -> str:
    r = d["reviews"][facet]
    return "pending" if r["status"] == "approved" and r.get("hash") != facet_hash(d, facet) else r["status"]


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


TOP_KEYS = {"slug", "language", "unitKey", "title", "titleVi", "order", "goal", "path", "level", "prerequisites", "objectives", "noteLocal", "lessons",
            "assessment", "generation", "source", "license", "attribution", "reviews"}


def _walk_text(x):
    if isinstance(x, str):
        yield x
    elif isinstance(x, dict):
        for k, v in x.items():
            if k not in ("reviews", "lexemeRef"):
                yield from _walk_text(v)
    elif isinstance(x, list):
        for v in x:
            yield from _walk_text(v)


class Ctx:
    """What other content exists, for cross-reference checks. Build with `context(root, reading_pack_dir)`."""
    def __init__(self, concepts: dict | None = None, approved_concepts: set | None = None, passages: set | None = None, approved_passages: set | None = None):
        self.concepts, self.approved_concepts, self.passages, self.approved_passages = concepts, approved_concepts, passages, approved_passages


def context(root: Path, reading_pack_dir: Path | None = None) -> Ctx:
    drafts = gram.load_all(root)
    concepts = {d["conceptKey"]: {e["key"] for e in d.get("exercises", [])} for d in drafts}
    approved = {d["conceptKey"] for d in drafts if gram.is_approved(d)}
    passages = None
    if reading_pack_dir is not None:
        rd = connect_readonly(Path(reading_pack_dir) / "reading.sqlite")
        try:
            passages = {r[0] for r in rd.execute("SELECT slug FROM passage")}
        finally:
            rd.close()
    return Ctx(concepts, approved, passages, None)


def _validate_activity(a, lang: str, where: str, ctx: Ctx | None) -> list:
    p = []
    if not isinstance(a, dict):
        return [f"{where}: activity must be an object"]
    kind = a.get("kind")
    allowed = {"key", "kind", "titleVi", "estMinutes"} | {"vocab": {"words"}, "grammar": {"concept"}, "speaking": {"prompt", "promptVi", "checklistVi", "modelExamples"},
                                                          "writing": {"prompt", "promptVi", "checklistVi", "modelExamples"}}.get(kind, {"passage"})
    if kind not in KINDS:
        return [f"{where}: kind must be one of {KINDS}"]
    if set(a) - allowed:
        p.append(f"{where}: unknown field(s) {sorted(set(a) - allowed)}")
    if not (isinstance(a.get("key"), str) and _PART.fullmatch(a["key"])):
        p.append(f"{where}: key must be lowercase words joined by hyphens")
    if not _str(a.get("titleVi"), hi=200):
        p.append(f"{where}: titleVi (Vietnamese instruction title) is required")
    if not (_is_int(a.get("estMinutes")) and 1 <= a["estMinutes"] <= 30):
        p.append(f"{where}: estMinutes must be 1-30")
    if kind == "vocab":
        ws = a.get("words")
        if not (isinstance(ws, list) and 6 <= len(ws) <= 20):
            p.append(f"{where}: a vocabulary activity lists 6-20 words")
        else:
            seen = set()
            for w in ws:
                if not (isinstance(w, dict) and set(w) <= {"surface", "headword", "pos", "hint", "lexemeRef"} and _str(w.get("surface"), hi=60) and _str(w.get("headword"), hi=60)):
                    p.append(f"{where}: each word is {{surface, headword, pos?, hint?}}")
                    break
                if w["surface"] in seen:
                    p.append(f"{where}: duplicate word {w['surface']!r}")
                seen.add(w["surface"])
    elif kind == "grammar":
        c = a.get("concept")
        if not (isinstance(c, str) and _KEY.fullmatch(c) and c.startswith(lang + ".")):
            p.append(f"{where}: concept must be a grammar conceptKey of this language")
        elif ctx and ctx.concepts is not None and c not in ctx.concepts:
            p.append(f"{where}: grammar concept {c} does not exist")
    elif kind in PASSAGE_KINDS:
        s = a.get("passage")
        if not (isinstance(s, str) and _SLUG.fullmatch(s) and s.startswith(lang + "-")):
            p.append(f"{where}: passage must be a reading passage slug of this language")
        elif ctx and ctx.passages is not None and s not in ctx.passages:
            p.append(f"{where}: passage {s} is not in the reading pack")
    else:  # speaking / writing
        if not (_str(a.get("prompt"), hi=400) and _str(a.get("promptVi"), hi=400) and _strs(a.get("checklistVi"), 2, 6) and _strs(a.get("modelExamples"), 1, 4)):
            p.append(f"{where}: needs prompt, promptVi, checklistVi (2-6 Vietnamese self-check items) and modelExamples (1-4)")
    return p


def validate_draft(d: dict, ctx: Ctx | None = None) -> list:
    p = []
    if not isinstance(d, dict):
        return ["draft must be an object"]
    extra = sorted(set(d) - TOP_KEYS)
    if extra:
        p.append(f"unknown field(s): {', '.join(extra)}")
    lang = d.get("language")
    if lang not in LANGS:
        return p + ["language must be en or zh"]
    k = d.get("unitKey")
    if not (isinstance(k, str) and _KEY.fullmatch(k) and k.startswith(lang + ".")):
        p.append(f"unitKey must look like '{lang}.some-unit'")
    elif d.get("slug") != k.replace(".", "-"):
        p.append("slug must equal the unitKey with '.' replaced by '-'")
    for f in ("title", "titleVi", "source", "license", "attribution"):
        if not _str(d.get(f), hi=600):
            p.append(f"{f} is required")
    if not (_is_int(d.get("order")) and d["order"] >= 0):
        p.append("order must be a non-negative integer")
    for name, extra_keys in (("goal", set()), ("path", set()), ("level", {"label", "order"})):
        o = d.get(name)
        keys = {"key", "title", "titleVi", "summaryVi"} - ({"summaryVi"} if name == "level" else set())
        if not (isinstance(o, dict) and set(o) == keys | extra_keys and isinstance(o.get("key"), str) and _KEY.fullmatch(o["key"]) and o["key"].startswith(lang + ".")
                and all(_str(o.get(x), hi=400) for x in keys - {"key"})):
            p.append(f"{name} must be {sorted(keys | extra_keys)} with a key like '{lang}.something'")
    lv = d.get("level")
    if isinstance(lv, dict) and (lv.get("label") not in LEVELS or not _is_int(lv.get("order"))):
        p.append(f"level.label must be one of {LEVELS} (a curated label, never an official scale) and level.order an integer")
    pre = d.get("prerequisites")
    if not (isinstance(pre, list) and all(isinstance(x, str) and _KEY.fullmatch(x) and x.startswith(lang + ".") and x != k for x in pre) and len(set(pre)) == len(pre)):
        p.append("prerequisites must list other unitKeys of the same language (may be empty)")
    if not _strs(d.get("objectives"), 2, 6):
        p.append("objectives must list 2-6 Vietnamese learning objectives")
    ls = d.get("lessons")
    kinds = set()
    if not (isinstance(ls, list) and 1 <= len(ls) <= 4):
        p.append("lessons must list 1-4 lessons")
    else:
        lk = set()
        for i, l in enumerate(ls):
            w = f"lesson {i + 1}"
            if not (isinstance(l, dict) and set(l) == {"key", "title", "titleVi", "activities"} and isinstance(l.get("key"), str) and _PART.fullmatch(l["key"]) and _str(l.get("title")) and _str(l.get("titleVi"))):
                p.append(f"{w}: must be {{key, title, titleVi, activities}}")
                continue
            if l["key"] in lk:
                p.append(f"{w}: duplicate lesson key")
            lk.add(l["key"])
            acts = l["activities"]
            if not (isinstance(acts, list) and 2 <= len(acts) <= 10):
                p.append(f"{w}: 2-10 activities")
                continue
            ak = set()
            for j, a in enumerate(acts):
                p += _validate_activity(a, lang, f"{w} activity {j + 1}", ctx)
                if isinstance(a, dict):
                    if a.get("key") in ak:
                        p.append(f"{w}: duplicate activity key {a.get('key')}")
                    ak.add(a.get("key"))
                    kinds.add(a.get("kind"))
        need = {"vocab", "grammar"} - kinds
        if need or not (kinds & {"reading", "listening"}) or not (kinds & {"speaking", "writing"}):
            p.append("a unit combines vocabulary, grammar, a reading or listening passage, and a speaking or writing activity")
    asm = d.get("assessment")
    if not (isinstance(asm, dict) and set(asm) == {"passPct", "criteriaVi", "items"} and _is_int(asm.get("passPct")) and 50 <= asm["passPct"] <= 100 and _strs(asm.get("criteriaVi"), 2, 6)
            and isinstance(asm.get("items"), list) and 3 <= len(asm["items"]) <= 15):
        p.append("assessment must be {passPct 50-100, criteriaVi (2-6), items (3-15)}")
    else:
        n_ex = 0
        seen = set()
        grammar_in_unit = {a.get("concept") for l in (ls if isinstance(ls, list) else []) if isinstance(l, dict) for a in l.get("activities", []) if isinstance(a, dict) and a.get("kind") == "grammar"}
        for i, it in enumerate(asm["items"]):
            w = f"assessment item {i + 1}"
            if isinstance(it, dict) and set(it) == {"concept", "exercise"}:
                n_ex += 1
                if it["concept"] not in grammar_in_unit:
                    p.append(f"{w}: concept {it['concept']} is not taught in this unit")
                elif ctx and ctx.concepts is not None and it["exercise"] not in ctx.concepts.get(it["concept"], set()):
                    p.append(f"{w}: exercise {it['exercise']} does not exist in {it['concept']}")
                if (it["concept"], it["exercise"]) in seen:
                    p.append(f"{w}: duplicate exercise")
                seen.add((it["concept"], it["exercise"]))
            elif isinstance(it, dict) and set(it) == {"selfCheck"} and _str(it["selfCheck"], hi=300):
                pass
            else:
                p.append(f"{w}: must be {{concept, exercise}} or {{selfCheck}}")
        if n_ex < 3:
            p.append("an assessment needs at least 3 machine-graded exercise items")
    g = d.get("generation")
    if not (isinstance(g, dict) and g.get("method") in GEN_METHODS and _str(g.get("note"), hi=600) and _DATE.fullmatch(str(g.get("date", "")))):
        p.append(f"generation must be {{method in {GEN_METHODS}, date, note}}")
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
    for s in _walk_text(d):
        m = _OFFICIAL.search(s)
        if m:
            p.append(f"official-level wording is not allowed (found {m.group(0)!r}); levels are curated labels")
            break
    if lang == "zh":
        if not _str(d.get("noteLocal"), hi=800):
            p.append("a Chinese unit needs noteLocal: a Taiwan-oriented usage and pronunciation note (Vietnamese)")
        zh_text = [s for s in _walk_text({k2: v for k2, v in d.items() if k2 not in ("noteLocal",)}) if _CJK.search(s)]
        bad = sorted({ch for s in zh_text for ch in s if ch in gram.SIMPLIFIED_ONLY})
        if bad:
            p.append(f"Simplified-only character(s) in Traditional (Taiwan) content: {''.join(bad)}")
    return p


def validate_set(drafts: list) -> list:
    """Cross-draft rules: unique keys/slugs/orders, prerequisites exist (same language) and are acyclic and EARLIER, goal/path/level definitions agree."""
    p, keys, slugs, defs = [], {}, set(), {}
    for d in drafts:
        k, s = d.get("unitKey"), d.get("slug")
        if k in keys:
            p.append(f"duplicate unitKey {k}")
        if s in slugs:
            p.append(f"duplicate slug {s}")
        keys[k] = d
        slugs.add(s)
        for name in ("goal", "path", "level"):
            o = d.get(name)
            if isinstance(o, dict) and "key" in o:
                if defs.setdefault((name, o["key"]), o) != o:
                    p.append(f"{name} {o['key']} is defined differently in {k}")
    by_order = {}
    for d in drafts:
        by_order.setdefault((d.get("language"), d.get("order")), []).append(d.get("unitKey"))
    for (lang, o), ks in by_order.items():
        if len(ks) > 1:
            p.append(f"{lang}: units {ks} share order {o}")
    paths = {}
    for d in drafts:
        for a, b in (("level", "path"), ("path", "goal")):
            if isinstance(d.get(a), dict) and isinstance(d.get(b), dict):
                if paths.setdefault((a, d[a].get("key")), d[b].get("key")) != d[b].get("key"):
                    p.append(f"{a} {d[a].get('key')} belongs to two {b}s")
    for d in drafts:
        for r in d.get("prerequisites", []):
            if r not in keys:
                p.append(f"{d['unitKey']}: prerequisite {r} does not exist")
            elif keys[r].get("order", 0) >= d.get("order", 0):
                p.append(f"{d['unitKey']}: prerequisite {r} must come earlier in the path (difficulty progression)")
    return p


def load(root: Path, lang: str, slug: str) -> dict:
    p = _dir(root, lang) / f"{slug}.json"
    if not _SLUG.fullmatch(slug) or not p.exists():
        raise CurriculumError(f"no such curriculum draft {lang}/{slug}")
    return json.loads(p.read_text(encoding="utf-8"))


def load_all(root: Path) -> list:
    return [load(root, lang, s) for lang in LANGS for s in list_slugs(root, lang)]


def save(root: Path, d: dict, ctx: Ctx | None = None) -> None:
    probs = validate_draft(d, ctx)
    if probs:
        raise CurriculumError(f"{d.get('slug')}: {probs[0]}")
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
        raise CurriculumError(f"facet must be one of {FACETS}")
    if decision not in STATUSES:
        raise CurriculumError(f"decision must be one of {STATUSES}")
    if decision != "pending" and not _NAME.fullmatch(reviewer or ""):
        raise CurriculumError("enter your name to record a decision")
    if len(note) > 300 or "\n" in note or "\r" in note:
        raise CurriculumError("note must be a single line of at most 300 characters")
    with _LOCK:
        d = load(root, lang, slug)
        if decision == "approved" and facet == "vocab" and any(not w.get("lexemeRef") for w in words(d)):
            raise CurriculumError("vocab: every word must be resolved to a dictionary entry before it can be approved")
        d["reviews"][facet] = {"status": decision, "by": "" if decision == "pending" else reviewer,
                               "on": "" if decision == "pending" else (today or datetime.date.today()).isoformat(), "note": note,
                               "hash": facet_hash(d, facet) if decision == "approved" else ""}
        save(root, d)
        return d


def resolve(d: dict, dictionary_dir: Path) -> list:
    ws = words(d)
    return ct.resolve({"language": d["language"], "vocab": ws}, dictionary_dir) if ws else []


def check_refs(d: dict, dictionary_dir: Path) -> list:
    ws = words(d)
    return ct.check_refs({"language": d["language"], "vocab": ws}, dictionary_dir) if ws else []


def unit_minutes(d: dict) -> int:
    return max(1, sum(a["estMinutes"] for l in d["lessons"] for a in l["activities"]))


def coverage(root: Path) -> dict:
    out = {}
    for lang in LANGS:
        ds = [load(root, lang, s) for s in list_slugs(root, lang)]
        out[lang] = {"units": len(ds), "approved": sum(1 for d in ds if is_approved(d)), "pending": sum(1 for d in ds if not is_approved(d)),
                     "activities": sum(len(l["activities"]) for d in ds for l in d["lessons"]), "words": sum(len(words(d)) for d in ds),
                     "minutes": sum(unit_minutes(d) for d in ds)}
    return out


# ---------------------------------------------------------------- pack
def create_db(path: Path, *, pack_id: str, pack_version: str, fixture: bool, redistributable: bool) -> sqlite3.Connection:
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(CURRICULUM_SQL.read_text(encoding="utf-8"))
        conn.execute("PRAGMA foreign_keys=ON")
        with conn:
            conn.executemany("INSERT INTO cu_meta(key,value) VALUES(?,?)", [
                ("schema_version", SCHEMA_VERSION), ("pack_id", pack_id), ("pack_version", pack_version),
                ("fixture", L._bool(fixture)), ("redistributable", L._bool(redistributable))])
    except Exception:
        conn.close()
        raise
    return conn


def _unit_rules(status: str, by, on, where: str, fixture: bool) -> None:
    if status == "preview" and not fixture:
        raise PackError(f"{where}: unreviewed curriculum is refused in a production pack")
    if status == "approved" and not (by and _DATE.fullmatch(on or "")):
        raise PackError(f"{where}: an approved unit needs a reviewer name and date")


def _passage_ref(slug: str) -> str:
    return gram.passage_ref(slug)


def write_drafts(con: sqlite3.Connection, drafts: list, *, fixture: bool, redistributable: bool, ctx: Ctx | None = None) -> int:
    ids = {d["unitKey"]: unit_id(d["unitKey"]) for d in drafts}
    done = set()
    for d in drafts:
        where = d["unitKey"]
        approved = is_approved(d)
        if not approved and not fixture:
            raise PackError(f"{where}: not fully approved; a production pack holds approved units only")
        if redistributable and not d.get("redistributable", False):
            raise PackError(f"{where}: redistributable pack holds a unit that is not redistributable")
        by = on = None
        if approved:
            on = max(d["reviews"][f]["on"] for f in FACETS)
            by = d["reviews"][max(FACETS, key=lambda f: d["reviews"][f]["on"])]["by"]
        _unit_rules("approved" if approved else "preview", by, on, where, fixture)
        g, pa, lv = d["goal"], d["path"], d["level"]
        lang = d["language"]
        if ("g", g["key"]) not in done:
            con.execute("INSERT INTO goal VALUES(?,?,?,?,?,?)", (goal_id(g["key"]), g["key"], lang, g["title"], g["titleVi"], g["summaryVi"]))
            done.add(("g", g["key"]))
        if ("p", pa["key"]) not in done:
            con.execute("INSERT INTO path VALUES(?,?,?,?,?,?,?)", (path_id(pa["key"]), pa["key"], goal_id(g["key"]), lang, pa["title"], pa["titleVi"], pa["summaryVi"]))
            done.add(("p", pa["key"]))
        if ("l", lv["key"]) not in done:
            con.execute("INSERT INTO level VALUES(?,?,?,?,?,?,?,?)", (level_id(lv["key"]), lv["key"], path_id(pa["key"]), lv["title"], lv["titleVi"], "curriculum-curated", lv["label"], lv["order"]))
            done.add(("l", lv["key"]))
        uid = ids[where]
        row = {"id": uid, "unit_key": where, "slug": d["slug"], "level_id": level_id(lv["key"]), "language_code": lang, "title": d["title"], "title_vi": d["titleVi"],
               "order_no": d["order"], "est_minutes": unit_minutes(d), "objectives_json": json.dumps(d["objectives"], ensure_ascii=False),
               "criteria_json": json.dumps(d["assessment"]["criteriaVi"], ensure_ascii=False), "note_local": d.get("noteLocal"), "source": d["source"], "license": d["license"],
               "attribution": d["attribution"], "generation_method": d["generation"]["method"], "redistributable": 1 if d.get("redistributable") else 0,
               "review_status": "approved" if approved else "preview", "reviewed_by": by, "reviewed_on": on}
        con.execute(f"INSERT INTO unit({','.join(row)}) VALUES({','.join('?' * len(row))})", list(row.values()))
        for i, l in enumerate(d["lessons"]):
            lid = lesson_id(where, l["key"])
            con.execute("INSERT INTO lesson VALUES(?,?,?,?,?,?)", (lid, uid, l["key"], l["title"], l["titleVi"], i))
            for j, a in enumerate(l["activities"]):
                aid = activity_id(where, l["key"], a["key"])
                ref, payload = None, {}
                if a["kind"] == "grammar":
                    ref = gram.concept_id(a["concept"])
                elif a["kind"] in PASSAGE_KINDS:
                    ref = _passage_ref(a["passage"])
                elif a["kind"] in ("speaking", "writing"):
                    payload = {k: a[k] for k in ("prompt", "promptVi", "checklistVi", "modelExamples")}
                con.execute("INSERT INTO activity VALUES(?,?,?,?,?,?,?,?,?)", (aid, lid, a["key"], j, a["kind"], a["titleVi"], a["estMinutes"], ref, json.dumps(payload, ensure_ascii=False, sort_keys=True)))
                if a["kind"] == "vocab":
                    for n, w in enumerate(a["words"]):
                        if not w.get("lexemeRef"):
                            raise PackError(f"{where}: word {w['surface']!r} is not resolved to a dictionary entry")
                        con.execute("INSERT INTO activity_word VALUES(?,?,?,?)", (aid, n, w["surface"], w["lexemeRef"]))
        con.execute("INSERT INTO assessment VALUES(?,?)", (uid, d["assessment"]["passPct"]))
        for i, it in enumerate(d["assessment"]["items"]):
            if "concept" in it:
                con.execute("INSERT INTO assessment_item VALUES(?,?,?,?,?,?)", (uid, i, "exercise", gram.exercise_id(it["concept"], it["exercise"]), gram.concept_id(it["concept"]), None))
            else:
                con.execute("INSERT INTO assessment_item VALUES(?,?,?,?,?,?)", (uid, i, "self-check", None, None, it["selfCheck"]))
    for d in drafts:
        for r in d.get("prerequisites", []):
            con.execute("INSERT INTO unit_prereq VALUES(?,?)", (ids[d["unitKey"]], ids[r]))
    return len(drafts)


def build_pack(store_root: Path, drafts: list, *, pack_id: str, pack_version: str, fixture: bool, redistributable: bool = False, dictionary_ref: dict,
               reading_ref: dict | None = None, grammar_ref: dict | None = None, ctx: Ctx | None = None, dictionary_dir: Path | None = None,
               reading_pack_dir: Path | None = None, grammar_pack_dir: Path | None = None) -> Path:
    for label, value in (("packId", pack_id), ("packVersion", pack_version)):
        if not _is_safe_name(value):
            raise PackError(f"unsafe {label}: {value!r}")
    if not drafts:
        raise PackError("a curriculum pack needs at least one unit")
    probs = validate_set(drafts)
    for d in drafts:
        probs += validate_draft(d, ctx)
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
        con = create_db(db, pack_id=pack_id, pack_version=pack_version, fixture=fixture, redistributable=redistributable)
        try:
            with con:
                write_drafts(con, sorted(drafts, key=lambda x: (x["language"], x["order"], x["slug"])), fixture=fixture, redistributable=redistributable, ctx=ctx)
            langs = sorted({r[0] for r in con.execute("SELECT DISTINCT language_code FROM unit")})
        finally:
            con.close()
        manifest = {"formatVersion": FORMAT_VERSION, "packKind": KIND, "schemaVersion": int(SCHEMA_VERSION), "packId": pack_id, "packVersion": pack_version,
                    "languages": langs, "fixture": fixture, "redistributable": redistributable,
                    "dictionaryPack": {"packId": dictionary_ref["packId"], "minPackVersion": dictionary_ref["minPackVersion"]},
                    "readingPack": ({"packId": reading_ref["packId"], "minPackVersion": reading_ref["minPackVersion"]} if reading_ref else None),
                    "grammarPack": ({"packId": grammar_ref["packId"], "minPackVersion": grammar_ref["minPackVersion"]} if grammar_ref else None),
                    "artifacts": [{"path": DB_NAME, "sha256": sha256_file(db), "bytes": db.stat().st_size}]}
        (tmp / MANIFEST).write_text(json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        validate_pack(tmp, dictionary_dir=dictionary_dir, reading_pack_dir=reading_pack_dir, grammar_pack_dir=grammar_pack_dir)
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
        ref.executescript(CURRICULUM_SQL.read_text(encoding="utf-8"))
        return sorted(ref.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' OR sql IS NOT NULL").fetchall(), key=lambda r: (r[0], r[1]))
    finally:
        ref.close()


def _check_manifest(m: dict) -> None:
    keys = {"formatVersion", "packKind", "schemaVersion", "packId", "packVersion", "languages", "fixture", "redistributable", "dictionaryPack", "readingPack", "grammarPack", "artifacts"}
    if set(m) != keys:
        raise PackError(f"manifest keys must be exactly {sorted(keys)}")
    if m["packKind"] != KIND:
        raise PackError(f"not a curriculum pack: packKind={m['packKind']!r}")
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
    if not gram._ref_ok(m["dictionaryPack"]) or not all(m[k] is None or gram._ref_ok(m[k]) for k in ("readingPack", "grammarPack")):
        raise PackError("dictionaryPack must be {packId, minPackVersion}; readingPack and grammarPack the same or null")
    a = m["artifacts"]
    if not (isinstance(a, list) and len(a) == 1 and isinstance(a[0], dict) and a[0].get("path") == DB_NAME and isinstance(a[0].get("sha256"), str) and _is_int(a[0].get("bytes"))):
        raise PackError(f"a curriculum pack has exactly one artifact {{path: {DB_NAME!r}, sha256, bytes}}")


def _check_content(con: sqlite3.Connection, m: dict) -> dict:
    rows = con.execute("SELECT id,unit_key,language_code,review_status,reviewed_by,reviewed_on,title,objectives_json,criteria_json FROM unit").fetchall()
    if not rows:
        raise PackError("a curriculum pack needs at least one unit")
    langs, ids = set(), {}
    for uid, key, lang, status, by, on, title, ob, cr in rows:
        if uid != unit_id(key) or not _KEY.fullmatch(key) or not key.startswith(lang + "."):
            raise PackError(f"unit {key}: id or key does not follow the stable-id rule")
        _unit_rules(status, by, on, f"unit {key}", m["fixture"])
        for raw in (ob, cr):
            try:
                if not isinstance(json.loads(raw), list):
                    raise ValueError
            except ValueError:
                raise PackError(f"unit {key}: a JSON list column is invalid") from None
        if _OFFICIAL.search(title or ""):
            raise PackError(f"unit {key}: official-level wording is not allowed")
        langs.add(lang)
        ids[uid] = key
    if sorted(langs) != sorted(m["languages"]):
        raise PackError("manifest languages do not match the units")
    for key, ul, ll in con.execute("SELECT u.unit_key,u.language_code,pa.language_code FROM unit u JOIN level l ON l.id=u.level_id JOIN path pa ON pa.id=l.path_id"):
        if ul != ll:
            raise PackError(f"unit {key}: level/path language differs from the unit")
    for a, b in con.execute("SELECT unit_id, requires_id FROM unit_prereq"):
        if ids[a].split(".")[0] != ids[b].split(".")[0]:
            raise PackError(f"{ids[a]}: prerequisite {ids[b]} is in another language")
    graph = {}
    for a, b in con.execute("SELECT unit_id, requires_id FROM unit_prereq"):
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
    for (uid,) in con.execute("SELECT id FROM unit"):
        kinds = {r[0] for r in con.execute("SELECT a.kind FROM activity a JOIN lesson l ON l.id=a.lesson_id WHERE l.unit_id=?", (uid,))}
        if not kinds >= {"vocab", "grammar"} or not kinds & {"reading", "listening"} or not kinds & {"speaking", "writing"}:
            raise PackError(f"unit {ids[uid]}: activities must combine vocabulary, grammar, a passage and a speaking or writing task")
        if con.execute("SELECT COUNT(*) FROM assessment_item WHERE unit_id=? AND kind='exercise'", (uid,)).fetchone()[0] < 3:
            raise PackError(f"unit {ids[uid]}: the assessment needs at least 3 machine-graded items")
    for key, kind, payload in con.execute("SELECT u.unit_key,a.kind,a.payload_json FROM activity a JOIN lesson l ON l.id=a.lesson_id JOIN unit u ON u.id=l.unit_id"):
        try:
            body = json.loads(payload)
        except ValueError:
            raise PackError(f"unit {key}: activity payload is not JSON") from None
        if kind in ("speaking", "writing") and not (isinstance(body, dict) and {"prompt", "promptVi", "checklistVi", "modelExamples"} <= set(body)):
            raise PackError(f"unit {key}: a {kind} activity lacks its prompt or checklist")
    return {"units": len(rows), "activities": con.execute("SELECT COUNT(*) FROM activity").fetchone()[0], "words": con.execute("SELECT COUNT(*) FROM activity_word").fetchone()[0],
            "languages": sorted(langs), "fixture": m["fixture"]}


def validate_pack(pack_dir: Path, *, dictionary_dir: Path | None = None, reading_pack_dir: Path | None = None, grammar_pack_dir: Path | None = None, require_real: bool = False) -> dict:
    pack_dir = Path(pack_dir)
    if not pack_dir.is_dir() or os.path.islink(pack_dir):
        raise PackError(f"not a pack directory: {pack_dir}")
    m = gram._load_manifest(pack_dir)
    _check_manifest(m)
    if require_real and m["fixture"]:
        raise PackError("fixture pack refused (require_real)")
    path = pack_dir / DB_NAME
    if sorted(p.name for p in pack_dir.iterdir()) != sorted([DB_NAME, MANIFEST]) or os.path.islink(path) or not path.is_file():
        raise PackError("a curriculum pack directory holds exactly manifest.json and curriculum.sqlite")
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
            raise PackError("database schema does not match data/schema/curriculum.sql")
        meta = dict(con.execute("SELECT key,value FROM cu_meta").fetchall())
        expect = {"schema_version": SCHEMA_VERSION, "pack_id": m["packId"], "pack_version": m["packVersion"], "fixture": L._bool(m["fixture"]), "redistributable": L._bool(m["redistributable"])}
        if set(meta) != META_KEYS or meta != expect:
            raise PackError("cu_meta does not match the manifest")
        report = _check_content(con, m)
        if reading_pack_dir is not None:
            rd = connect_readonly(Path(reading_pack_dir) / "reading.sqlite")
            try:
                have = {r[0] for r in rd.execute("SELECT id FROM passage")}
            finally:
                rd.close()
            bad = [r[0] for r in con.execute("SELECT ref_id FROM activity WHERE kind IN ('reading','listening','dictation')") if r[0] not in have]
            if bad:
                raise PackError(f"{len(bad)} passage reference(s) are not in the reading pack")
            report["passageRefs"] = "checked"
        if grammar_pack_dir is not None:
            gc = connect_readonly(Path(grammar_pack_dir) / "grammar.sqlite")
            try:
                gcs = {r[0] for r in gc.execute("SELECT id FROM concept")}
                gex = {r[0] for r in gc.execute("SELECT id FROM exercise")}
            finally:
                gc.close()
            bad = [r[0] for r in con.execute("SELECT ref_id FROM activity WHERE kind='grammar'") if r[0] not in gcs]
            bad += [r[0] for r in con.execute("SELECT exercise_id FROM assessment_item WHERE kind='exercise'") if r[0] not in gex]
            if bad:
                raise PackError(f"{len(bad)} grammar reference(s) are not in the grammar pack")
            report["grammarRefs"] = "checked"
        if dictionary_dir is not None:
            dc = connect_readonly(Path(dictionary_dir) / "content.sqlite")
            try:
                have = {r[0] for r in dc.execute("SELECT id FROM lexeme")}
            finally:
                dc.close()
            bad = [r[0] for r in con.execute("SELECT lexeme_ref FROM activity_word") if r[0] not in have]
            if bad:
                raise PackError(f"{len(bad)} word(s) are not in the dictionary pack")
            report["vocabRefs"] = "checked"
        return report
    finally:
        con.close()


def assemble(root: Path, *, preview: bool = False, ctx: Ctx | None = None) -> tuple:
    """Drafts for build_pack. Production: fully approved units whose referenced grammar concepts are also approved. preview=True: every valid unit."""
    drafts, included, skipped = [], [], []
    for d in load_all(root):
        tag = f"{d['language']}/{d['slug']}"
        if validate_draft(d, ctx):
            skipped.append(f"{tag} (invalid)")
        elif not preview and not is_approved(d):
            skipped.append(tag)
        elif not preview and ctx and ctx.approved_concepts is not None and any(a.get("concept") not in ctx.approved_concepts for l in d["lessons"] for a in l["activities"] if a["kind"] == "grammar"):
            skipped.append(f"{tag} (references grammar that is not approved)")
        else:
            drafts.append(d)
            included.append(tag)
    keys = {d["unitKey"] for d in drafts}
    while True:
        drop = [d for d in drafts if any(r not in keys for r in d.get("prerequisites", []))]
        if not drop:
            break
        for d in drop:
            drafts.remove(d)
            keys.discard(d["unitKey"])
            skipped.append(f"{d['language']}/{d['slug']} (prerequisite not in pack)")
            included.remove(f"{d['language']}/{d['slug']}")
    return drafts, included, skipped
