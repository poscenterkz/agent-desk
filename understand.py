"""Разбор фразы: какая команда и за какой период. Без интернета и без внешних библиотек."""
from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date, timedelta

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


@dataclass(frozen=True)
class Request:
    command: dict
    period: Period | None


def normalize(text: str) -> str:
    text = text.lower().replace("ё", "е")
    return re.sub(r"\s+", " ", re.sub(r"[^а-яa-z0-9 ]", " ", text)).strip()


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


_ENDINGS = sorted("""ями ами ого его ому ему ыми ими иях ях ах ам ям ов ев ей ой ый ий ая яя ое ее ые ие
    ую юю ия ию ии ью ом ем а я о е ы и у ю ь""".split(), key=len, reverse=True)
_FILLERS = set("""по на за с со без в и не что чего как мы нам мне кто кому дай дайте покажи покажите открой
    откройте сделай сформируй отчет отчеты список журнал""".split())


def _stem(word: str) -> str:
    """Отбрасывает окончание: распознаватель часто слышит «кассовая» вместо «кассовую»."""
    for ending in _ENDINGS:
        if word.endswith(ending) and len(word) - len(ending) >= 3:
            return word[: -len(ending)]
    return word


def _stems(text: str) -> set[str]:
    words = normalize(text).split()
    return {_stem(w) for w in words if w not in _FILLERS} or {_stem(w) for w in words}


def find_command(text: str, commands: list[dict]) -> dict | None:
    """Побеждает фраза, в которой совпало больше слов: «возвраты поставщикам» важнее, чем «возвраты»."""
    heard = {_stem(w) for w in normalize(text).split()}
    best: tuple[tuple[int, int], dict] | None = None
    for command in commands:
        for phrase in command["phrases"]:
            stems = _stems(phrase)
            score = (len(stems), sum(map(len, stems)))
            if stems <= heard and (best is None or score > best[0]):
                best = (score, command)
    return best[1] if best else None


def after_wake_word(text: str, wake_words: list[str]) -> str | None:
    """Возвращает часть фразы после обращения или None, если обращения не было."""
    words = normalize(text).split()
    names = {normalize(w) for w in wake_words}
    for i, word in enumerate(words):
        if word in names:
            return " ".join(words[i + 1:])
    return None


def understand(text: str, commands: list[dict], today: date | None = None) -> Request | None:
    today = today or date.today()
    command = find_command(text, commands)
    if command is None:
        return None
    period = None
    if command.get("period"):
        period = parse_period(text, today) or Period(today, today, "за сегодня")
    return Request(command, period)


def vocabulary(config: dict) -> list[str]:
    """Все слова, которые должен знать распознаватель. Чем их меньше, тем точнее он слышит."""
    words: set[str] = set()
    for phrase in config["wake_words"] + [p for c in config["commands"] for p in c["phrases"]]:
        words.update(normalize(phrase).split())
    words.update(["дай", "дайте", "покажи", "покажите", "открой", "откройте", "сделай", "сформируй", "мне", "нам", "отчет", "отчеты", "по", "за", "с", "со", "на", "и", "в", "журнал", "список", "сколько", "какая", "какие", "мы", "сегодня", "сегодняшний", "вчера", "вчерашний", "позавчера", "день", "дня", "дней", "неделя", "неделю", "недели", "месяц", "месяца", "год", "года", "квартал", "этот", "эту", "это", "этого", "текущий", "прошлый", "прошлую", "прошлого", "предыдущий", "последние", "последний", "два", "три", "четыре", "пять", "шесть", "семь", "десять", "четырнадцать", "тридцать", "девяносто", "двадцать"])
    for name in MONTH_NAMES:
        words.add(name)
    words.update(["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"])
    for stem in list(_UNITS) + list(_TEENS):
        if stem == "трет":
            words.update(["третье", "третьего"])
        else:
            words.update([stem + "ое", stem + "ого"])
    # В словаре модели часть слов записана через «ё», поэтому даём оба написания.
    for plain, dotted in (("отчет", "отчёт"), ("расчет", "расчёт"), ("учет", "учёт"), ("четверт", "четвёрт"),
                          ("продается", "продаётся")):
        words.update([w.replace(plain, dotted) for w in words if plain in w])
    return sorted(words)
