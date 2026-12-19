"""Open English WordNet (WN-LMF XML, plain or .gz): English definitions for the existing English lexemes.

Scope: enrichment only. A WordNet sense is attached to a lexeme that already exists (CEFR-J / Octanove), matched on
lemma + part of speech. No lexeme, level or translation is ever created from WordNet, and a definition is never put
in `gloss` (that table holds translations); it goes in `sense.definition` with `definition_language = 'en'`.
Ordering follows WordNet's own sense order for the entry. Nothing is generated or reworded.
"""
import gzip
import re
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

from etl.identity import stable_id
from etl.normalize import clean, lookup_key
from etl.records import AdapterResult, Parsed, Quarantined

CC_BY_4 = "https://creativecommons.org/licenses/by/4.0/"
# Dictionary part of speech -> WordNet letters. `s` (adjective satellite) belongs to adjective. Function words have none.
POS_TO_WN = {"noun": ("n",), "verb": ("v",), "adjective": ("a", "s"), "adverb": ("r",)}
NO_WN_POS = ("pronoun", "preposition", "determiner", "conjunction", "number", "interjection", "modal-auxiliary",
             "be-verb", "do-verb", "have-verb", "infinitive-to", "unknown")
MAX_DEF = 2000


class OewnError(ValueError):
    pass


def _open(path: Path):
    path = Path(path)
    return gzip.open(path, "rb") if path.suffix == ".gz" else open(path, "rb")


def _check_no_entities(path: Path) -> None:
    with _open(path) as fh:
        if re.search(rb"<!ENTITY", fh.read(65536)):
            raise OewnError("XML entity declarations are not accepted")


def read_lexicon_meta(path: Path) -> dict:
    """Lexicon attributes (id, label, version, license, url, language) read from the file itself."""
    _check_no_entities(path)
    with _open(path) as fh:
        for _ev, el in ET.iterparse(fh, events=("start",)):
            if el.tag == "Lexicon":
                return dict(el.attrib)
    raise OewnError("no <Lexicon> element: not a WN-LMF file")


def parse_oewn(path: Path, wanted: set | None = None) -> AdapterResult:
    """One record per (entry, sense). `wanted` = lookup keys (casefolded lemmas) of the lexemes to enrich; senses of any
    other lemma are counted as out_of_scope instead of being kept. Counts: input = imported + rejected + out_of_scope."""
    _check_no_entities(path)
    res = AdapterResult()
    res.counts["out_of_scope"] = 0
    defs, entries, lexicons = {}, [], 0
    with _open(path) as fh:
        for _ev, el in ET.iterparse(fh, events=("end",)):
            if el.tag == "Synset":
                d = el.find("Definition")
                defs[el.get("id")] = (el.get("partOfSpeech"), clean(d.text or "") if d is not None else "", el.get("ili", ""))
                el.clear()
            elif el.tag == "LexicalEntry":
                lem = el.find("Lemma")
                entries.append((el.get("id"), lem.get("writtenForm") if lem is not None else None,
                                lem.get("partOfSpeech") if lem is not None else None,
                                [(s.get("id"), s.get("synset")) for s in el.findall("Sense")]))
                el.clear()
            elif el.tag == "Lexicon":
                lexicons += 1
    if lexicons != 1:
        raise OewnError(f"expected exactly one <Lexicon>, found {lexicons}")
    seen = set()
    for eid, lemma, pos, senses in sorted(entries, key=lambda e: e[0] or ""):
        for n, (sid, syn) in enumerate(senses):
            res.counts["input"] += 1
            loc = f"entry {eid} sense {n + 1}"
            if not (eid and lemma and clean(lemma) and pos and sid and syn):
                res.quarantine.append(Quarantined(loc, f"{eid}|{lemma}|{pos}|{sid}", "missing-field"))
                res.counts["rejected"] += 1
                continue
            if sid in seen:
                res.quarantine.append(Quarantined(loc, sid, "duplicate-sense-id"))
                res.counts["rejected"] += 1
                continue
            seen.add(sid)
            sp, text, ili = defs.get(syn, (None, "", ""))
            if sp is None or not text:
                res.quarantine.append(Quarantined(loc, f"{sid} -> {syn}", "no-definition" if sp is not None else "unknown-synset"))
                res.counts["rejected"] += 1
                continue
            if len(text) > MAX_DEF:
                res.quarantine.append(Quarantined(loc, sid, "definition-too-long"))
                res.counts["rejected"] += 1
                continue
            if wanted is not None and lookup_key(lemma, "en") not in wanted:
                res.counts["out_of_scope"] += 1
                continue
            res.records.append(Parsed(sid, loc, text, {"entry": eid, "synset": syn, "ili": ili},
                                      {"lemma": clean(lemma), "pos": pos, "definition": text, "ordinal": n, "entry": eid, "synset": syn}))
            res.counts["imported"] += 1
    return res


def match_lexemes(con, lemma: str, wn_pos: str) -> list:
    """Existing English lexemes a WordNet (lemma, pos) enriches. Exact-case lemma first; casefold only when no exact match
    exists ('March' must not take the senses of 'march'). Returns [(lexeme_id, identity_key)], sorted."""
    pos_all = [p for p, wns in POS_TO_WN.items() if wn_pos in wns]
    if not pos_all:
        return []
    rows = con.execute("SELECT id, identity_key, lemma FROM lexeme WHERE language_code='en' AND lookup_key=? AND part_of_speech IN (%s)"
                       % ",".join("?" * len(pos_all)), (lookup_key(lemma, "en"), *pos_all)).fetchall()
    exact = [r for r in rows if r[2] == clean(lemma)]
    return sorted((r[0], r[1]) for r in (exact or rows))


def load_oewn_definitions(con, release, result: AdapterResult) -> dict:
    """Insert matched senses (one transaction). Returns match statistics. Never creates lexemes."""
    from etl.load import _SR, _insert_release, _record_rows
    stats = Counter()
    with con:
        rid = _insert_release(con, release)
        recs = sorted(result.records, key=lambda r: r.source_key)
        matched = []
        for rec in recs:
            ms = match_lexemes(con, rec.fields["lemma"], rec.fields["pos"])
            if ms:
                matched.append((rec, ms))
            else:
                stats["unmatched_senses"] += 1
        srs = _record_rows(rid, [r for r, _ in matched])
        con.executemany(_SR, list(srs.values()))
        rows = []
        for rec, ms in matched:
            for lid, key in ms:
                rows.append((stable_id(key, "sense", "oewn", rec.source_key), lid, srs[rec.source_key][0],
                             f"{rec.fields['ordinal']:03d}|{rec.source_key}|{key}", rec.fields["definition"], "en", None))
        con.executemany("INSERT INTO sense(id,lexeme_id,source_record_id,source_sense_key,definition,definition_language,usage_note) "
                        "VALUES(?,?,?,?,?,?,?)", rows)
        stats["senses_inserted"] = len(rows)
        stats["lexemes_enriched"] = len({r[1] for r in rows})
    return dict(stats)


def definition_coverage(con, enriched: set | None = None) -> dict:
    """Truthful coverage of English lexemes by level: with an English definition, without one, and why (no WordNet POS)."""
    out = {}
    q = """SELECT la.scale, la.level_label, l.id, l.part_of_speech,
                  EXISTS(SELECT 1 FROM sense s WHERE s.lexeme_id=l.id AND s.definition_language='en' AND s.definition IS NOT NULL)
           FROM level_assignment la JOIN lexeme l ON l.id=la.lexeme_id WHERE l.language_code='en'"""
    # `enriched` (a set of lexeme ids) lets a dry run report coverage without writing anything.
    seen = set()
    for scale, level, lid, pos, has in con.execute(q):
        if (lid, level) in seen:
            continue
        seen.add((lid, level))
        c = out.setdefault(level, {"lexemes": 0, "with_definition": 0, "without_wordnet_pos": 0, "wordnet_pos_but_no_match": 0})
        c["lexemes"] += 1
        if (lid in enriched) if enriched is not None else has:
            c["with_definition"] += 1
        elif pos in POS_TO_WN:
            c["wordnet_pos_but_no_match"] += 1
        else:
            c["without_wordnet_pos"] += 1
    tot = {k: sum(v[k] for v in out.values()) for k in ("lexemes", "with_definition", "without_wordnet_pos", "wordnet_pos_but_no_match")}
    for v in [*out.values(), tot]:
        v["percent"] = round(100 * v["with_definition"] / v["lexemes"], 1) if v["lexemes"] else 0.0
    return {"levels": dict(sorted(out.items())), "total": tot}


def dry_run(con, result: AdapterResult) -> dict:
    """Match without writing: how many senses and lexemes would be enriched, and coverage by level."""
    enriched, unmatched, senses = set(), 0, 0
    for rec in result.records:
        ms = match_lexemes(con, rec.fields["lemma"], rec.fields["pos"])
        if not ms:
            unmatched += 1
        for lid, _k in ms:
            enriched.add(lid)
            senses += 1
    return {"senses_would_insert": senses, "unmatched_senses": unmatched, "lexemes_enriched": len(enriched), "coverage": definition_coverage(con, enriched)}
