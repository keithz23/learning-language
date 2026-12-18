"""Deterministic identity keys and UUIDv5 ids (never from gloss/level/release)."""
import uuid

from etl.normalize import clean

NAMESPACE: uuid.UUID = uuid.uuid5(uuid.NAMESPACE_URL, "urn:offline-language-hub:v1")


def en_identity_key(lemma: str, pos: str) -> str:
    return f"en|{clean(lemma)}|{pos}"


def zh_identity_key(trad: str, simp: str, pinyin_numbered: str) -> str:
    return f"zh|{clean(trad)}|{clean(simp)}|{pinyin_numbered.strip()}"


def stable_id(*parts: str) -> str:
    return str(uuid.uuid5(NAMESPACE, "|".join(parts)))
