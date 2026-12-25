"""Разбор фразы: какая команда и за какой период. Без интернета и без внешних библиотек."""
from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date, timedelta
from difflib import SequenceMatcher

from words import normalize
from words import stem as _stem

MONTHS = [
    ("январ",), ("феврал",), ("март",), ("апрел",), ("май", "мая", "мае"), ("июн",),
    ("июл",), ("август",), ("сентябр",), ("октябр",), ("ноябр",), ("декабр",),
]
MONTH_NAMES = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль",
               "август", "сентябрь", "октябрь", "ноябрь", "декабрь"]
_UNITS = {"перв": 1, "втор": 2, "трет": 3, "четверт": 4, "пят": 5, "шест": 6,
          "седьм": 7, "восьм": 8, "девят": 9}
_TEENS = {"десят": 10, "одиннадцат": 11, "двенадцат": 12, "тринадцат": 13, "четырнадцат": 14,
          "пятнадцат": 15, "шестнадцат": 16, "семнадцат": 17, "восемнадцат": 18,
          "девятнадцат": 19, "двадцат": 20, "тридцат": 30}
_ORDINAL_END = r"(?:ое|ого|ый|ье|ьего|ий|ым|ому|ьему)"
_COUNTS = {"два": 2, "две": 2, "три": 3, "четыре": 4, "пять": 5, "шесть": 6, "семь": 7,
           "десять": 10, "четырнадцать": 14, "тридцать": 30, "девяносто": 90}


class UnknownDate(ValueError):
    """Дату назвали, но такой нет, например 31 ноября."""


@dataclass(frozen=True)
class Period:
    start: date
    end: date
    label: str


def _month_of(word: str) -> int | None:
    for index, stems in enumerate(MONTHS, 1):
        if any(word == s if len(s) == 3 else word.startswith(s) for s in stems):
            return index
    return None


def _ordinal(word: str) -> int | None:
    if word.isdigit():
        return int(word)
    for table in (_TEENS, _UNITS):
        for stem, value in table.items():
            if re.fullmatch(stem + _ORDINAL_END, word):
                return value
    return None


def _days_in(words: list[str]) -> list[int | None]:
    """Числа месяца по словам: «двадцать пятое» считается одним числом."""
    result: list[int | None] = []
    for i, word in enumerate(words):
        value = _ordinal(word)
        previous = words[i - 1] if i else ""
        if value is not None and value < 10 and previous in ("двадцать", "тридцать"):
            value += 20 if previous == "двадцать" else 30
        result.append(value if value is not None and 1 <= value <= 31 else None)
    return result


def _month_period(month: int, year: int, today: date) -> Period:
    last = calendar.monthrange(year, month)[1]
    label = f"за {MONTH_NAMES[month - 1]}" + ("" if year == today.year else f" {year} года")
    return Period(date(year, month, 1), date(year, month, last), label)


def _recent_year(month: int, day: int, today: date) -> int:
    """Названный месяц без года: ближайший прошедший или текущий."""
    return today.year if (month, day) <= (today.month, today.day) else today.year - 1


def _safe_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _say(day: date) -> str:
    return day.strftime("%d.%m.%Y")


def parse_period(text: str, today: date) -> Period | None:
    words = normalize(text).split()
    joined = " ".join(words)

    if "позавчера" in words:
        day = today - timedelta(days=2)
        return Period(day, day, "за позавчера")
    if "вчера" in words or "вчерашний" in words:
        day = today - timedelta(days=1)
        return Period(day, day, "за вчера")
    if "сегодня" in words or "сегодняшний" in words:
        return Period(today, today, "за сегодня")

    match = re.search(r"последн\w+ (\w+) (?:дн|ден)\w*", joined)
    if match:
        number = int(match[1]) if match[1].isdigit() else _COUNTS.get(match[1])
        if number:
            return Period(today - timedelta(days=number - 1), today, f"за последние {number} дн.")

    past = bool(re.search(r"\b(прошл|предыдущ)\w+", joined))
    if re.search(r"\bнедел\w+", joined):
        monday = today - timedelta(days=today.weekday())
        if past:
            return Period(monday - timedelta(days=7), monday - timedelta(days=1), "за прошлую неделю")
        return Period(monday, today, "за эту неделю")
    if re.search(r"\bквартал\w*", joined):
        first = 3 * ((today.month - 1) // 3) + 1
        start = date(today.year, first, 1)
        if past:
            end = start - timedelta(days=1)
            return Period(date(end.year, end.month - 2, 1), end, "за прошлый квартал")
        return Period(start, today, "за этот квартал")

    months = [(i, m) for i, w in enumerate(words) if (m := _month_of(w))]
    if months:
        position, month = months[-1]
        explicit = re.search(r"\b(20\d\d)\b", joined)
        year = int(explicit[1]) if explicit else None
        days = [(i, d) for i, d in enumerate(_days_in(words[:position])) if d]
        if len(days) >= 2:
            first_day, last_day = days[0][1], days[-1][1]
            start_month = months[0][1] if len(months) > 1 else month
            if len(months) > 1:
                before = [d for i, d in days if i < months[0][0]]
                first_day = before[-1] if before else first_day
            end_year = year or _recent_year(month, last_day, today)
            start_year = end_year - 1 if start_month > month else end_year
            start = _safe_date(start_year, start_month, first_day)
            end = _safe_date(end_year, month, last_day)
            if start and end and start <= end:
                return Period(start, end, f"с {_say(start)} по {_say(end)}")
            raise UnknownDate
        if len(days) == 1:
            day_value = days[0][1]
            day = _safe_date(year or _recent_year(month, day_value, today), month, day_value)
            if day is None:
                raise UnknownDate
            return Period(day, day, f"за {_say(day)}")
        chosen = year or (today.year if month <= today.month else today.year - 1)
        if past and not year:
            chosen = today.year - 1
        return _month_period(month, chosen, today)

    if re.search(r"\bмесяц\w*", joined):
        if past:
            last = today.replace(day=1) - timedelta(days=1)
            return _month_period(last.month, last.year, today)
        return Period(today.replace(day=1), today, "за этот месяц")
    if re.search(r"\bгод\w*", joined):
        if past:
            return Period(date(today.year - 1, 1, 1), date(today.year - 1, 12, 31), "за прошлый год")
        return Period(date(today.year, 1, 1), today, "за этот год")
    return None


_FILLERS = set("""по на за с со без в и не что чего как мы нам мне кто кому дай дайте покажи покажите открой
    откройте сделай сформируй отчет отчеты список журнал""".split())


def _stems(text: str) -> set[str]:
    words = normalize(text).split()
    return {_stem(w) for w in words if w not in _FILLERS} or {_stem(w) for w in words}


def _ratio(first: str, second: str) -> float:
    return SequenceMatcher(None, first, second, autojunk=False).ratio()


def _alike(first: str, second: str) -> float:
    if first == second:
        return 1.0
    ratio = _ratio(first, second) if min(len(first), len(second)) >= 5 else 0.0
    return ratio if ratio >= 0.8 else 0.0


def _glued(phrase: list[str], words: list[str]) -> tuple[float, set[int]]:
    """Сравнение без пробелов: «средничек» вместо «средний чек». Возвращает сходство и номера слов."""
    target, best = "".join(phrase), (0.0, set())
    if len(target) < 8:
        return best
    for size in range(1, len(phrase) + 2):
        for i in range(len(words) - size + 1):
            piece = "".join(words[i:i + size])
            if abs(len(piece) - len(target)) <= 4 and (ratio := _ratio(target, piece)) > best[0]:
                best = (ratio, set(range(i, i + size)))
    return best if best[0] >= 0.85 else (0.0, set())


def match_commands(text: str, commands: list[dict]) -> list[tuple[dict, set[int]]]:
    """Подходящие команды и номера слов, которые к ним относятся, лучшая первой.

    Побеждает фраза, в которой совпало больше слов, а среди равных самая похожая.
    """
    words = normalize(text).split()
    heard = [_stem(w) for w in words]
    found = []
    for command in commands:
        for phrase in command["phrases"]:
            stems, used, likeness = _stems(phrase), set(), 1.0
            for stem in stems:
                closest, number = max(((_alike(stem, h), -i) for i, h in enumerate(heard)), default=(0.0, 0))
                likeness = min(likeness, closest)
                used.add(-number)
            glued = not likeness
            if glued:
                likeness, used = _glued(normalize(phrase).split(), words)
            score = (len(stems), not glued, likeness, sum(map(len, stems)))
            if likeness:
                found.append((score, command, used))
    found.sort(key=lambda item: item[0], reverse=True)
    return [item[1:] for item in found]


def find_command(text: str, commands: list[dict]) -> dict | None:
    found = match_commands(text, commands)
    return found[0][0] if found else None


_NAME = re.compile(r"^(?:(?:ну|эй|так) )?(?:уан|ван|вон|уон|джарвис)(?: |$)")


def without_name(text: str) -> str:
    """Имя говорить не нужно, но если его сказали, команда всё равно должна сработать."""
    return " ".join(_fix_month(word) for word in _NAME.sub("", normalize(text)).split())


_MONTH_WORDS = MONTH_NAMES + """января февраля марта апреля июня июля августа сентября октября ноября декабря""".split()


def _fix_month(word: str) -> str:
    """«декадрь» и «дикабрь» вместо «декабрь»."""
    if len(word) < 6 or _month_of(word):
        return word
    ratio, month = max((_ratio(word, month), month) for month in _MONTH_WORDS)
    return month if ratio >= 0.8 else word
