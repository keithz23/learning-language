"""Load normalized adapter output into content.sqlite (one transaction per call)."""
import json
import sqlite3
from dataclasses import dataclass
from pathlib import Path

from etl.sqlite_ro import connect_readonly
from etl.cefrj import SCALE_CEFRJ, SCALE_OCTANOVE
from etl.identity import en_identity_key, stable_id, zh_identity_key
from etl.normalize import clean, lookup_key, pinyin_marked
from etl.records import AdapterResult


@dataclass(frozen=True)
class ReleaseMeta:
    slug: str
    version: str
    url: str | None
    license: str
    attribution: str
    input_sha256: str
    retrieved_at: str


def _json(meta: dict) -> str:
    return json.dumps(meta, sort_keys=True, ensure_ascii=False)


def _insert_release(con, release: ReleaseMeta) -> str:
    rid = stable_id(release.slug, release.version, release.input_sha256)
    con.execute(
        "INSERT OR IGNORE INTO source_release(id,source_slug,release_version,source_url,license,"
        "attribution,input_sha256,retrieved_at) VALUES(?,?,?,?,?,?,?,?)",
        (rid, release.slug, release.version, release.url, release.license,
         release.attribution, release.input_sha256, release.retrieved_at))
    return rid


def _record_rows(rid: str, records) -> dict:
    """source_key -> source_record row, in sorted order."""
    out = {}
    for rec in sorted(records, key=lambda r: r.source_key):
        out[rec.source_key] = (stable_id(rid, rec.source_key), rid, rec.source_key, rec.locator,
                               rec.original_text, _json(rec.raw_metadata))
    return out


_SR = ("INSERT INTO source_record(id,release_id,source_key,locator,original_text,raw_metadata_json) "
       "VALUES(?,?,?,?,?,?)")
_LEX = ("INSERT OR IGNORE INTO lexeme(id,identity_key,language_code,locale,lemma,lookup_key,"
        "part_of_speech,source_record_id) VALUES(?,?,?,?,?,?,?,?)")
_FORM = ("INSERT INTO form(id,lexeme_id,text,lookup_key,script,locale,kind,source_record_id) "
         "VALUES(?,?,?,?,?,?,?,?)")


def _refuse_lexeme_mismatch(con, lex) -> None:
    """INSERT OR IGNORE may only absorb a lexeme with the exact same identity (CEFR-J/Octanove
    overlap); an existing row with the same id but a different lemma or POS is an error."""
    seen = {}
    for lid, key, _lang, _loc, lemma, _lk, pos, _srid in lex:
        row = con.execute("SELECT lemma, part_of_speech FROM lexeme WHERE id=?", (lid,)).fetchone()
        want = seen.setdefault(lid, (lemma, pos))
        for have in (row, want):
            if have is not None and tuple(have) != (lemma, pos):
                raise ValueError(f"lexeme identity {key!r} already exists with a different lemma/POS: "
                                 f"{tuple(have)!r} vs {(lemma, pos)!r}")


def load_en_levels(con: sqlite3.Connection, release: ReleaseMeta, result: AdapterResult) -> None:
    recs = sorted(result.records, key=lambda r: r.source_key)
    for rec in recs:
        if rec.fields["scale"] not in (SCALE_CEFRJ, SCALE_OCTANOVE):
            raise ValueError(f"unknown scale {rec.fields['scale']!r} for {rec.source_key!r}: "
                             f"expected {SCALE_CEFRJ!r} or {SCALE_OCTANOVE!r}")
    with con:
        rid = _insert_release(con, release)
        srs = _record_rows(rid, recs)
        con.executemany(_SR, list(srs.values()))
        lex, forms, levels = [], [], []
        for rec in recs:
            f = rec.fields
            srid = srs[rec.source_key][0]
            key = en_identity_key(f["lemma"], f["pos"])
            lid = stable_id(key)
            lex.append((lid, key, "en", "en", f["lemma"], lookup_key(f["lemma"], "en"), f["pos"], srid))
            seen = set()
            for text, kind in ([(f["lemma"], "lemma")]
                               + [(v, "variant") for v in f["variants"] if v != f["lemma"]]):
                if (text, kind) in seen:
                    continue
                seen.add((text, kind))
                forms.append((stable_id(key, "form", kind, text), lid, text,
                              lookup_key(text, "en"), "Latn", "en", kind, srid))
            levels.append((stable_id(key, "level", f["scale"], f["level"]),
                           lid, f["scale"], f["level"], srid))
        # English forms/levels are keyed by identity only (release-independent); a repeat of the
        # same form/level from another record of the same lexeme is a logical duplicate -> ignored.
        _refuse_lexeme_mismatch(con, lex)
        con.executemany(_LEX, lex)
        con.executemany(_FORM.replace("INSERT", "INSERT OR IGNORE", 1), forms)
        con.executemany(
            "INSERT OR IGNORE INTO level_assignment(id,lexeme_id,scale,level_label,source_record_id) VALUES(?,?,?,?,?)",
            levels)


def load_cedict(con: sqlite3.Connection, release: ReleaseMeta, result: AdapterResult) -> None:
    recs = sorted(result.records, key=lambda r: r.source_key)
    owners = {}
    for rec in recs:
        key = zh_identity_key(rec.fields["trad"], rec.fields["simp"], rec.fields["pinyin_numbered"])
        if key in owners:
            raise ValueError(f"identity key collision {key!r}: records {owners[key]!r} and "
                             f"{rec.source_key!r} (same traditional, simplified and pinyin)")
        owners[key] = rec.source_key
    with con:
        rid = _insert_release(con, release)
        srs = _record_rows(rid, recs)
        con.executemany(_SR, list(srs.values()))
        lex, forms, prons, senses, glosses = [], [], [], [], []
        for rec in recs:
            f = rec.fields
            srid = srs[rec.source_key][0]
            key = zh_identity_key(f["trad"], f["simp"], f["pinyin_numbered"])
            lid = stable_id(key)
            lex.append((lid, key, "zh", "zh", f["trad"], lookup_key(f["trad"], "zh"), None, srid))
            forms.append((stable_id(key, "form", "lemma", f["trad"]), lid, f["trad"],
                          lookup_key(f["trad"], "zh"), "Hant", "zh", "lemma", srid))
            if f["simp"] != f["trad"]:
                forms.append((stable_id(key, "form", "simplified", f["simp"]), lid, f["simp"],
                              lookup_key(f["simp"], "zh"), "Hans", "zh", "simplified", srid))
            for ptype, value in (("pinyin-numbered", f["pinyin_numbered"]),
                                 ("pinyin-marked", pinyin_marked(f["pinyin_numbered"]))):
                prons.append((stable_id(key, "pron", ptype, value), lid, None, "zh", ptype, value, srid))
            for ordinal, text in enumerate(f["glosses"]):
                sid = stable_id(key, "sense", str(ordinal))
                senses.append((sid, lid, srid, str(ordinal), None, None, None))
                glosses.append((stable_id(key, "gloss", str(ordinal), "en", text),
                                sid, "en", text, srid, "source"))
        con.executemany(_LEX, lex)
        con.executemany(_FORM, forms)
        con.executemany("INSERT INTO pronunciation(id,lexeme_id,sense_id,locale,type,value,source_record_id) "
                        "VALUES(?,?,?,?,?,?,?)", prons)
        con.executemany("INSERT INTO sense(id,lexeme_id,source_record_id,source_sense_key,definition,"
                        "definition_language,usage_note) VALUES(?,?,?,?,?,?,?)", senses)
        con.executemany("INSERT INTO gloss(id,sense_id,language,text,source_record_id,quality) "
                        "VALUES(?,?,?,?,?,?)", glosses)


def load_synthetic_vi(con: sqlite3.Connection, release: ReleaseMeta, path: Path) -> None:
    row = con.execute("SELECT value FROM schema_meta WHERE key='fixture'").fetchone()
    if not row or row[0] != "true":
        raise ValueError("synthetic vi glosses are allowed only in fixture packs (schema_meta.fixture='true')")
    entries = json.loads(Path(path).read_text(encoding="utf-8"))
    with con:
        rid = _insert_release(con, release)
        srs, glosses = [], []
        for e in sorted(entries, key=lambda e: (e["identity_key"], e["sense_ordinal"])):
            key, ordinal, text = e["identity_key"], e["sense_ordinal"], e["text"]
            if not text.startswith("[SYNTHETIC]"):
                raise ValueError(f"synthetic gloss must start with [SYNTHETIC]: {text!r}")
            senses = con.execute(
                "SELECT s.id FROM sense s JOIN lexeme l ON l.id=s.lexeme_id "
                "WHERE l.identity_key=? AND s.source_sense_key=?", (key, str(ordinal))).fetchall()
            if len(senses) != 1:
                raise ValueError(f"no sense for {key!r} ordinal {ordinal}")
            skey = f"{key}#{ordinal}"
            srid = stable_id(rid, skey)
            srs.append((srid, rid, skey, None, None, _json({"synthetic": True})))
            glosses.append((stable_id(key, "gloss", str(ordinal), "vi", text), senses[0][0], "vi", text,
                            srid, "synthetic"))
        con.executemany(_SR, srs)
        con.executemany("INSERT INTO gloss(id,sense_id,language,text,source_record_id,quality) "
                        "VALUES(?,?,?,?,?,?)", glosses)


def _sort_key(row):
    return [(v is None, str(type(v)), v) for v in row]


def logical_dump(db_path: Path) -> dict:
    con = connect_readonly(db_path)
    try:
        tables = [r[0] for r in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        return {t: sorted((tuple(r) for r in con.execute(f"SELECT * FROM {t}")), key=_sort_key)
                for t in tables}
    finally:
        con.close()
