"""Приведение слов к общему виду."""
from __future__ import annotations

import re

_ENDINGS = sorted("""ями ами ого его ому ему ыми ими иях ях ах ам ям ов ев ей ой ый ий ая яя ое ее ые ие
    ую юю ия ию ии ью ом ем а я о е ы и у ю ь""".split(), key=len, reverse=True)

_NUMBER_STEMS = """перв втор трет четверт пят шест седьм восьм девят десят""".split()
_NUMBER_WORDS = "один два три четыре пять шесть семь восемь девять десять".split()
NUMBERS = {w: str(i) for i, w in enumerate(_NUMBER_WORDS, 1)}
NUMBERS |= {s + e: str(i) for i, s in enumerate(_NUMBER_STEMS, 1)
            for e in ("ый", "ой", "ий", "ое", "ье", "ого", "ьего", "ому", "ьему", "ом", "ьем", "ая", "ья", "ую", "ью")}
NUMBERS |= {str(i): str(i) for i in range(1, 1000)}


def normalize(text: str) -> str:
    text = text.lower().replace("ё", "е")
    text = re.sub(r"\s+", " ", re.sub(r"[^а-яa-z0-9 ]", " ", text)).strip()
    return re.sub(r"\bза(?=(?:поза)?вчера\b|сегодня\b)", "за ", text)  # распознаватель сливает: «завчера»


def stem(word: str) -> str:
    """Отбрасывает окончание: распознаватель часто слышит «кассовая» вместо «кассовую»."""
    for ending in _ENDINGS:
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            return word[: -len(ending)]
    return word
