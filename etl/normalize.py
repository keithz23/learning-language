"""Text normalization helpers (NFC only, never NFKC)."""
import re
import unicodedata

_POS = {
    "noun", "verb", "adjective", "adverb", "pronoun", "preposition",
    "determiner", "conjunction", "number", "interjection",
    "modal-auxiliary", "be-verb", "do-verb", "have-verb", "infinitive-to",
}


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def clean(s: str) -> str:
    return nfc(s).replace("\u00a0", " ").strip()


def lookup_key(text: str, language: str) -> str:
    text = clean(text)
    if language == "en":
        return text.casefold()
    return text


def map_pos(raw: str) -> str:
    key = re.sub(r"[\s_]+", "-", (raw or "").strip().lower())
    return key if key in _POS else "unknown"


_TONE = {"1": "\u0304", "2": "\u0301", "3": "\u030c", "4": "\u0300"}
_SYLLABLE = re.compile(r"^([A-Za-z:]+?)([1-5])?$")
_VOWELS = "aeiouü"
_NASALS = {"m", "n", "ng", "hm", "hng"}


def _convert(token: str) -> str:
    m = _SYLLABLE.match(token)
    if not m:
        return token
    base, digit = m.groups()
    base = base.replace("u:", "ü").replace("U:", "Ü")
    if ":" in base:
        return token
    if digit is None or digit == "5":
        return nfc(base)
    low = base.lower()
    idx = -1
    if "a" in low:
        idx = low.index("a")
    elif "e" in low:
        idx = low.index("e")
    elif "ou" in low:
        idx = low.index("o")
    else:
        for i in range(len(low) - 1, -1, -1):
            if low[i] in _VOWELS:
                idx = i
                break
    if idx < 0:
        if low in _NASALS:
            idx = 0
        else:
            return token
    return nfc(base[: idx + 1] + _TONE[digit] + base[idx + 1:])


def pinyin_marked(numbered: str) -> str:
    return " ".join(_convert(t) for t in numbered.split(" "))
