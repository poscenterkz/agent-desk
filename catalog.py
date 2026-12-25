"""Склады, группы, товары, контрагенты и сотрудники из открытой базы ONE.

ONE при запуске пишет catalog.txt: вид, идентификатор, название через табуляцию. Файл остаётся на компьютере.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path

from words import NUMBERS, normalize, stem

_LATIN = [("sch", "ш"), ("sh", "ш"), ("ch", "ч"), ("ph", "ф"), ("oo", "у"), ("ee", "и"), ("ck", "к"), ("qu", "кв")]
_LETTERS = dict(zip("abcdefghijklmnopqrstuvwxyz", "абкдефгхижклмнопкрстуввксиз"))
_LETTERS.update(x="кс", y="и", z="з")
_OPTIONAL = {"склад", "магазин", "групп", "товар", "номер", "ооо", "тоо", "ип"}


@dataclass(frozen=True)
class Item:
    kind: str
    ref: str
    name: str


class Ambiguous(ValueError):
    pass


def _tokens(text: str) -> list[str]:
    result = []
    for word in normalize(text).split():
        if word.isascii() and word.isalpha():
            for latin, russian in _LATIN:
                word = word.replace(latin, russian)
            word = "".join(_LETTERS.get(c, c) for c in word)
        result.append(NUMBERS.get(word) or stem(word))
    short = [t for t in result if t not in _OPTIONAL]
    return short or result


def _close(first: str, second: str) -> float:
    if first == second:
        return 1.0
    if min(len(first), len(second)) < 4 or first[0].isdigit() or second[0].isdigit():
        return 0.0
    matcher = SequenceMatcher(None, first, second, autojunk=False)
    limit = 0.8 if min(len(first), len(second)) > 4 else 0.75
    if matcher.real_quick_ratio() < limit or matcher.quick_ratio() < limit:
        return 0.0
    ratio = matcher.ratio()
    return ratio if ratio >= limit else 0.0


class Catalog:
    def __init__(self, items: list[Item] = ()) -> None:
        self.items = list(items)
        self.tokens = [_tokens(item.name) for item in self.items]
        self.index: dict[str, set[int]] = defaultdict(set)
        for number, tokens in enumerate(self.tokens):
            for token in tokens:
                self.index[token].add(number)

    @classmethod
    def read(cls, path: Path) -> "Catalog":
        items = []
        try:
            for line in path.read_text(encoding="utf-8-sig").splitlines():
                parts = line.split("\t")
                if len(parts) == 3 and parts[2].strip():
                    items.append(Item(parts[0], parts[1], parts[2].strip()))
        except OSError:
            pass
        return cls(items)

    def find(self, text: str, kinds: tuple[str, ...]) -> Item | None:
        """Ищет по порядку видов. Все сказанные слова должны быть в названии."""
        spoken = _tokens(text)
        found: dict[int, float] | None = None
        for word in spoken:
            here: dict[int, float] = {}
            for token, numbers in self.index.items():
                if likeness := _close(word, token):
                    for number in numbers:
                        here[number] = max(here.get(number, 0), likeness)
            found = here if found is None else {n: found[n] + v for n, v in here.items() if n in found}
        for kind in kinds:
            scored = sorted(((round(score / len(spoken), 2) * len(spoken) / max(len(self.tokens[n]), len(spoken)), n)
                             for n, score in (found or {}).items() if self.items[n].kind == kind), reverse=True)
            if not scored:
                continue
            best = [n for score, n in scored if score == scored[0][0]]
            # Группу или склад берём по лучшему совпадению, товар только если он назван однозначно.
            if len(best) == 1 and (kind != "товар" or len(scored) == 1 or scored[0][0] >= 0.99):
                return self.items[best[0]]
            names = ", ".join(self.items[n].name for _, n in scored[:3])
            raise Ambiguous(f"Подходит {len(scored)}: {names}. Скажите точнее.")
        return None
