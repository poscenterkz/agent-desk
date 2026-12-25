"""Полный разбор фразы: какой отчёт открыть и как его настроить.

Имя говорить не нужно, поэтому фраза принимается, только если понятны все её слова. Обычный разговор так не проходит.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from difflib import SequenceMatcher

from catalog import Catalog
from understand import (_COUNTS, _month_of, _ordinal, Period, match_commands, normalize, parse_period, without_name)

FIELDS = {
    "склад": r"склад\w*|магазин\w*", "товар": r"товар\w*|номенклатур\w*",
    "сотрудник": r"сотрудник\w*|кассир\w*|продав\w*", "клиент": r"клиент\w*|покупател\w*|контрагент\w*",
    "поставщик": r"поставщик\w*", "день": r"дням|дни|дня|датам?", "организация": r"организаци\w*|фирм\w*",
    "касса": r"касс(?:а|ам|ы|у|е)", "оплата": r"(?:вид\w* )?оплат\w*", "причина": r"причин\w*",
}
SORTS = {
    "сумма": r"сумм\w*|выручк\w*", "количество": r"количеств\w*|штук\w*", "наценка": r"наценк\w*|прибыл\w*|марж\w*",
    "скидка": r"скидк\w*", "себестоимость": r"себестоимост\w*",
    "название": r"наименовани\w*|названи\w*|алфавит\w*|имен\w*",
}
_DIM = "(?:" + "|".join(FIELDS.values()) + ")"
_DIMS = rf"{_DIM}(?: (?:и по|и|по) {_DIM}|(?= {_DIM}) {_DIM})*"
_PLURAL = r"(?:\w+(?:ам|ям)|вид\w* оплат\w*)"
_SORT = "(?:" + "|".join(SORTS.values()) + ")"
_ADD = r"(?:добав\w*|плюс|еще)"
_DEL = r"(?:убер\w*|убрать|убира\w*|удал\w*|без|скро\w*|исключ\w*)"
_SORTING = r"(?:отсортир\w*|сортир\w*|упорядоч\w*|поряд\w*)"
_GROUPING = r"(?:с?группир\w*|разбе\w*|разбив\w*|в разрезе)"
_UP, _DOWN = r"(?:по )?возрастани\w*", r"(?:по )?убывани\w*"
_FILL = set("""по на за с со без в во и а ну не мне нам дай дайте давай покажи покажите показать показывай открой откройте
    сделай сделать сформируй отчет отчеты только чисто теперь пожалуйста хочу посмотреть посмотрим выведи вывести
    вывод поставь установи выбери фильтр фильтром отбор отбором этот это что там же еще да так конкретному период
    периоды число числа год года настройка настройки группировка группировку группировки сколько мы кто кому чего как какой какая какие журнал список""".split())
_ASKED = re.compile(r"\b(?:покаж\w*|показ\w*|только|чисто|фильтр\w*|отбор\w*|выбер\w*|остав\w*|дай|по|вывед\w*)\b")
_HINTS = {
    "склад": ("склад",), "магазин": ("склад",), "групп": ("группа",), "товар": ("товар", "группа"),
    "номенклатур": ("товар", "группа"), "поставщик": ("контрагент",), "клиент": ("контрагент",),
    "покупател": ("контрагент",), "контрагент": ("контрагент",), "сотрудник": ("сотрудник",),
    "кассир": ("сотрудник",), "продав": ("сотрудник",),
}
_PERIOD = re.compile(r"сегодня\w*|позавчера|вчера\w*|прошл\w+|предыдущ\w+|последн\w+|текущ\w+|эт(?:от|у|о|ого|ой)|недел\w+|"
                     r"месяц\w*|квартал\w*|год\w*|дн\w+|день|двадцать|тридцать|20\d\d|\d\d?")


class NotFound(ValueError):
    """Команда понятна, а название склада, группы или товара в базе не нашлось."""


@dataclass
class Request:
    command: dict | None  # None: настроить уже открытый отчёт
    period: Period | None = None
    options: list[str] = field(default_factory=list)
    names: list[str] = field(default_factory=list)


def _field(text: str, table: dict[str, str]) -> str | None:
    return next((name for name, pattern in table.items() if re.fullmatch(pattern, text)), None)


def _fields(text: str) -> list[str]:
    result = []
    for found in re.finditer(_DIM, text):
        name = _field(found[0], FIELDS)
        if name and name not in result:
            result.append(name)
    return result


class _Phrase:
    """Текст, из которого по очереди забираем понятые куски."""

    def __init__(self, text: str) -> None:
        self.text = text

    def take(self, pattern: str) -> re.Match | None:
        found = re.search(rf"(?<!\w)(?:{pattern})(?!\w)", self.text)
        if found:
            self.text = re.sub(r" +", " ", self.text[:found.start()] + " | " + self.text[found.end():]).strip()
        return found


def _options(phrase: _Phrase) -> list[str]:
    options = []
    if phrase.take(r"сброс\w*(?: вс\w+)?(?: настройк\w*)?|как было|верни как было"):
        options.append("reset")
    if phrase.take(r"сверн\w*(?: вс\w+)?(?: групп\w*)?"):
        options.append("fold=1")
    if phrase.take(r"разверн\w*(?: вс\w+)?(?: групп\w*)?"):
        options.append("fold=0")
    while found := phrase.take(rf"{_DEL}(?: вс\w+)? (?:фильтр\w*|отбор\w*)(?: (?:по )?(?P<one>{_DIM}))?"
                               rf"|(?:по )?вс(?:е|ем|ех) (?P<all>{_DIM})"):
        options.append("clear=" + ((_fields(found["one"] or found["all"] or "") or ["all"])[0]))
    if phrase.take(rf"{_DEL} документ\w*"):
        options.append("detail=0")
    if phrase.take(rf"(?:{_ADD}|с|по) документ\w*"):
        options.append("detail=1")
    if phrase.take(rf"{_DEL} групп\w{{0,3}}(?! \w*(?:{_DIM}))|(?:только|одни) товар\w*"):
        options.append("level=items")
    if phrase.take(rf"(?:с|{_ADD}) групп(?:ами|ы)|групп\w* и товар\w*|товар\w* по группам"):
        options.append("level=all")
    if phrase.take(r"(?:только|одни|чисто)(?: по)? групп\w{0,3}(?: товар\w*)?|по группам(?: товар\w*)?"):
        options.append("level=groups")

    order = None
    if found := phrase.take(rf"{_SORTING}(?: вывод\w*)?(?: по)?(?: (?P<f>{_SORT}))?(?: (?P<d>{_UP}|{_DOWN}))?"
                            rf"(?: (?P<g>{_SORT}))?|по (?P<h>{_SORT})(?: (?P<e>{_UP}|{_DOWN}))?"):
        by = found["f"] or found["g"] or found["h"]
        order = [_field(by, SORTS) if by else "", found["d"] or found["e"] or ""]
    if found := phrase.take(rf"{_UP}|{_DOWN}|сначала (?:больш|крупн|дорог)\w*|сначала (?:мал|мелк|дешев)\w*"):
        order = [order[0] if order else "", found[0]]
    if order:
        by, way = order[0] or "сумма", order[1]
        up = "возраст" in way or bool(re.search("мал|мелк|дешев", way)) or (by == "название" and "убыв" not in way)
        options.append(f"sort={by}:{'asc' if up else 'desc'}")

    while found := phrase.take(rf"{_DEL}(?: группировк\w*)?(?: по)? (?P<f>{_DIMS})"):
        options.append("delgroup=" + ",".join(_fields(found["f"])))
    while found := phrase.take(rf"{_ADD}(?: в)?(?: группировк\w*)?(?: по)? (?P<f>{_DIMS})"):
        options.append("addgroup=" + ",".join(_fields(found["f"])))
    while found := phrase.take(rf"{_GROUPING}(?: по)? (?P<f>{_DIMS})"):
        options.append("group=" + ",".join(_fields(found["f"])))
    if found := phrase.take(rf"по (?={_PLURAL})(?P<f>{_DIMS})"):
        options.append("group=" + ",".join(_fields(found["f"])))
    return options


def _take_period(phrase: _Phrase, today: date) -> Period | None:
    text = " ".join(phrase.text.replace("|", " ").split())
    period = parse_period(text, today)
    if period:
        phrase.text = " ".join("|" if (_PERIOD.fullmatch(w) or w in _COUNTS or _month_of(w) or _ordinal(w)) else w
                               for w in phrase.text.split())
    return period


def _take_names(phrase: _Phrase, catalog: Catalog, asked: bool) -> tuple[list[str], list[str], list[str]]:
    """Склады, группы, товары и люди. Возвращает настройки, их названия и слова, которые остались непонятными."""
    options, names, unknown = [], [], []
    for part in phrase.text.split("|"):
        runs, hint, run = [], None, []
        for word in part.split():
            kinds = next((k for start, k in _HINTS.items() if word.startswith(start)), None)
            if kinds:
                runs.append((hint, run))
                hint, run = (word, kinds), []
            else:
                run.append(word)
        runs.append((hint, run))
        for hint, run in runs:
            while run and run[0] in _FILL:
                run.pop(0)
            while run and run[-1] in _FILL:
                run.pop()
            if not run:
                if hint:
                    name = _fields(hint[0])
                    if name and asked and not hint[0].startswith("товар"):
                        options.append("group=" + name[0])
                    else:
                        unknown.append(hint[0])
                continue
            kinds = hint[1] if hint else ("склад", "группа") + (("товар", "контрагент", "сотрудник") if asked else ())
            pieces = [" ".join(run)]
            items = [catalog.find(pieces[0], kinds)]
            if not items[0]:  # «химия центральный»: два названия подряд
                for i in range(1, len(run)):
                    both = [catalog.find(" ".join(run[:i]), kinds),
                            catalog.find(" ".join(run[i:]), ("склад", "группа"))]
                    if all(both) and both[0].kind != both[1].kind:
                        items = both
                        break
            if not all(items):
                if hint and len(run) <= 3 and len(phrase.text.split()) <= 6:
                    raise NotFound(f"Не нашёл в базе: {hint[0]} {pieces[0]}.")
                unknown += run
                continue
            for item in items:
                options.append(f"filter={item.kind}:{item.ref}")
                names.append(item.name)
    return options, names, unknown


def _known_phrases() -> list[str]:
    fields = ["складам", "товарам", "сотрудникам", "кассирам", "клиентам", "поставщикам", "дням"]
    sorts = ["сумме", "количеству", "прибыли", "наценке", "скидке", "себестоимости", "названию"]
    result = ["только группы", "без групп", "группы и товары", "по алфавиту", "убери товары", "убери фильтры",
              "все склады", "все товары", "сверни группы", "разверни группы", "сбрось настройки", "с документами",
              "без документов"]
    result += [f"сортировка по {x}{way}" for x in sorts for way in ("", " по возрастанию")]
    return result + [f"{start} по {x}" for x in fields for start in ("группировка", "добавь группировку", "убери группировку")]


_KNOWN = _known_phrases()


def _guess(text: str) -> str | None:
    """Короткую настройку могли расслышать неточно: «сортировка посуму», «по альфавиту». Берём самую похожую."""
    glued = text.replace(" ", "")
    if len(glued) < 7:
        return None
    ratio, phrase = max((SequenceMatcher(None, glued, known.replace(" ", ""), autojunk=False).ratio(), known)
                        for known in _KNOWN)
    return phrase if ratio >= 0.8 else None


def _rest(text: str, catalog: Catalog, today: date) -> tuple[Request, list[str]]:
    phrase = _Phrase(text)
    asked = bool(_ASKED.search(text))
    options = _options(phrase)
    period = _take_period(phrase, today)
    more, names, unknown = _take_names(phrase, catalog, asked)
    return Request(None, period, options + more, names), unknown


def parse(text: str, commands: list[dict], catalog: Catalog | None = None, opened: dict | None = None,
          today: date | None = None) -> Request | None:
    """opened: команда, которой открыт отчёт на экране. None в ответе: это не команда."""
    today, catalog = today or date.today(), catalog or Catalog()
    text = without_name(text)
    if not text:
        return None

    problem = None
    if opened:
        try:
            request, unknown = _rest(text, catalog, today)
            if not unknown and (request.options or request.period):
                return request
        except ValueError as error:
            problem = error

    words = text.split()
    for command, used in match_commands(text, commands):
        if command["id"] == "cashier" and len(words) == 1:
            continue  # слово «касса» в магазине звучит постоянно
        left = " ".join("|" if i in used else w for i, w in enumerate(words))
        try:
            request, unknown = _rest(left, catalog, today)
        except ValueError as error:
            problem = problem or error
            continue
        if unknown and not (len(unknown) == 1 and len(words) >= 5):
            continue
        if request.options and command["kind"] not in ("report", "journal") and not command.get("period"):
            continue
        if opened and opened["id"] == command["id"] and request.options and not request.period:
            return request
        request.command = command
        if not command.get("period"):
            request.period = None
        elif not request.period and command["period"] != "own":  # own: форма сама знает свой период
            request.period = Period(today, today, "за сегодня")
        return request
    if opened and (guess := _guess(text)):
        return _rest(guess, Catalog(), today)[0]
    if problem:
        raise problem
    return None
