import json
from datetime import date
from pathlib import Path

import pytest

from catalog import Ambiguous, Catalog, Item
from phrase import NotFound, parse
from understand import UnknownDate, parse_period

CONFIG = json.loads((Path(__file__).parent / "commands.json").read_text(encoding="utf-8"))
TODAY = date(2026, 12, 25)  # пятница


@pytest.mark.parametrize("text, command, start, end", [
    ("дай мне продажи за сегодня", "sales", (2026, 12, 25), (2026, 12, 25)),
    ("дай мне продажи за декабрь", "sales", (2026, 12, 1), (2026, 12, 31)),
    ("сколько мы продали вчера", "sales", (2026, 12, 24), (2026, 12, 24)),
    ("покажи выручку за прошлую неделю", "sales", (2026, 12, 14), (2026, 12, 20)),
    ("закупки за прошлый месяц", "purchases", (2026, 11, 1), (2026, 11, 30)),
    ("прибыль за этот год", "sales", (2026, 1, 1), (2026, 12, 25)),
    ("продажи с первого по пятнадцатое декабря", "sales", (2026, 12, 1), (2026, 12, 15)),
    ("продажи с двадцать пятого ноября по пятое декабря", "sales", (2026, 11, 25), (2026, 12, 5)),
    ("возвраты за двадцать третье декабря", "returns", (2026, 12, 23), (2026, 12, 23)),
    ("открой журнал чеков", "receipts", (2026, 12, 25), (2026, 12, 25)),
    ("открой журнал кассовых смен за последние семь дней", "shifts", (2026, 12, 19), (2026, 12, 25)),
    ("продажи по сотрудникам за вчера", "sales_staff", (2026, 12, 24), (2026, 12, 24)),
    ("чего не хватает за прошлую неделю", "shortage", (2026, 12, 14), (2026, 12, 20)),
    ("возвраты поставщикам за декабрь", "supplier_returns", (2026, 12, 1), (2026, 12, 31)),
    ("продажи за март", "sales", (2026, 3, 1), (2026, 3, 31)),
    ("продажи за май", "sales", (2026, 5, 1), (2026, 5, 31)),
    ("продажи за прошлый декабрь", "sales", (2025, 12, 1), (2025, 12, 31)),
    ("продажи за прошлый квартал", "sales", (2026, 7, 1), (2026, 9, 30)),
])
def test_command_and_period(text, command, start, end):
    request = parse(text, CONFIG["commands"], today=TODAY)
    assert request.command["id"] == command
    assert (request.period.start, request.period.end) == (date(*start), date(*end))


def test_month_ahead_means_last_year():
    period = parse_period("за декабрь", date(2027, 1, 10))
    assert (period.start, period.end) == (date(2026, 12, 1), date(2026, 12, 31))
    assert parse_period("за прошлый квартал", date(2027, 2, 1)).start == date(2026, 10, 1)
    assert parse_period("за прошлый месяц", date(2027, 1, 10)).start == date(2026, 12, 1)


@pytest.mark.parametrize("text, command", [
    ("покажи остатки", "stock"), ("кому мы должны", "settlements"),
    ("кто нам должен", "settlements"), ("открой номенклатуру", "goods"),
    ("покажи список поставщиков", "partners"), ("что заказать", "autoorder"), ("покажи минусовые остатки", "negative"), ("что заканчивается", "ending"),
])
def test_commands_without_period(text, command):
    request = parse(text, CONFIG["commands"], today=TODAY)
    assert request.command["id"] == command and request.period is None


def test_unknown_phrase_and_wrong_date():
    assert parse("какая сегодня погода", CONFIG["commands"], today=TODAY) is None
    with pytest.raises(UnknownDate):
        parse("продажи за тридцать первое ноября", CONFIG["commands"], today=TODAY)


def test_every_phrase_opens_its_own_command():
    for command in CONFIG["commands"]:
        for phrase in command["phrases"]:
            assert parse("покажи " + phrase, CONFIG["commands"], today=TODAY).command["id"] == command["id"]


@pytest.mark.parametrize("heard, command", [
    ("покажи продажи поставщикам", "sales_suppliers"), ("покажи продажи кассира", "sales_staff"),
    ("покажи расходные кассовая ордера", "cash_out"), ("покажи движение по банку", "bank"),
    ("покажи товара без цен", "no_price"), ("покажи минуса остатки", "negative"),
    ("покажи перемещение", "transfers"), ("покажи открой кассы", "cashier"),
])
def test_endings_heard_wrong(heard, command):
    """Настоящие ошибки распознавания из проверки на слух."""
    assert parse(heard, CONFIG["commands"], today=TODAY).command["id"] == command


def test_similar_word_is_accepted():
    assert parse("номинклатура", CONFIG["commands"], today=TODAY).command["id"] == "goods"


@pytest.mark.parametrize("heard, command", [
    ("средничек за прошлую неделю", "receipt_stats"), ("прайслист", "price_list"),
    ("расходные кассовые ардера", "cash_out"), ("приходный кассовые ордеры завчера", "cash_in"),
])
def test_glued_and_misheard(heard, command):
    assert parse(heard, CONFIG["commands"], today=TODAY).command["id"] == command


NAMES = {"склад": ["Центральный склад", "Магазин на Абая", "Магазин 1", "Магазин 2"],
         "группа": ["Бытовая химия", "Бакалея", "Сигареты", "Напитки", "Хлеб"],
         "товар": ["Coca-Cola 0,5 л", "Coca-Cola 1 л", "Сигареты Parliament Aqua", "Сахар весовой"],
         "контрагент": ["ТОО Ромашка"], "сотрудник": ["Иванова Алия"]}
CATALOG = Catalog([Item(kind, name, name) for kind, names in NAMES.items() for name in names])
SALES = CONFIG["commands"][0]


@pytest.mark.parametrize("text, options", [
    ("группировка по сотрудникам и дням", ["group=сотрудник,день"]), ("по складам", ["group=склад"]),
    ("добавь группировку по складам", ["addgroup=склад"]), ("убери товары", ["delgroup=товар"]),
    ("только группы", ["level=groups"]), ("выведи только группы", ["level=groups"]), ("без групп", ["level=items"]),
    ("отсортируй по количеству", ["sort=количество:desc"]), ("по алфавиту", ["sort=название:asc"]),
    ("сортировка по прибыли по возрастанию", ["sort=наценка:asc"]),
    ("чисто показать химию", ["filter=группа:Бытовая химия"]), ("бакалею", ["filter=группа:Бакалея"]),
    ("покажи сигареты", ["filter=группа:Сигареты"]), ("по складу центральный", ["filter=склад:Центральный склад"]),
    ("магазин два", ["filter=склад:Магазин 2"]), ("товар парламент", ["filter=товар:Сигареты Parliament Aqua"]),
    ("все склады", ["clear=склад"]), ("убери фильтр по складу", ["clear=склад"]), ("убери фильтры", ["clear=all"]),
    ("с документами", ["detail=1"]), ("сверни", ["fold=1"]), ("разверни", ["fold=0"]), ("сбрось настройки", ["reset"]),
    ("сортировка посуму", ["sort=сумма:desc"]), ("по альфавиту", ["sort=название:asc"]),
    ("группировка по слодам", ["group=склад"]), ("бес групп", ["level=items"]),
])
def test_open_report_is_adjusted(text, options):
    request = parse(text, CONFIG["commands"], CATALOG, SALES, TODAY)
    assert request.command is None and request.options == options


def test_period_of_open_report():
    request = parse("а теперь за прошлый месяц", CONFIG["commands"], CATALOG, SALES, TODAY)
    assert request.command is None and request.period.start == date(2026, 11, 1)


def test_everything_in_one_phrase():
    request = parse("покажи продажи за ноябрь по складу центральный группа химия", CONFIG["commands"], CATALOG, None, TODAY)
    assert request.command["id"] == "sales" and request.period.start == date(2026, 11, 1)
    assert request.names == ["Центральный склад", "Бытовая химия"]


def test_unclear_names():
    with pytest.raises(Ambiguous):
        parse("товар кока кола", CONFIG["commands"], CATALOG, SALES, TODAY)
    with pytest.raises(NotFound):
        parse("склад неизвестный", CONFIG["commands"], CATALOG, SALES, TODAY)


@pytest.mark.parametrize("opened", [None, SALES])
@pytest.mark.parametrize("text", ["он закрыл продажи и ушел домой", "касса", "хлеб привезли вчера", "привет как дела у тебя",
                                  "там товары без цен лежат на полке", "план работы на завтра", "позови кассира", "по товарищески", "только группа поддержки"])
def test_ordinary_talk_is_ignored(text, opened):
    assert parse(text, CONFIG["commands"], CATALOG, opened, TODAY) is None


def test_name_is_not_required_but_allowed():
    assert parse("уан продажи", CONFIG["commands"], today=TODAY).command["id"] == "sales"


def test_misheard_month():
    assert parse("история цен за декадрь", CONFIG["commands"], today=TODAY).period.start == date(2026, 12, 1)


def test_dashboard():
    board = parse("покажи дашборд", CONFIG["commands"], CATALOG, None, TODAY)
    assert board.command["id"] == "dashboard" and board.period is None
    full = parse("дэшборд за прошлый месяц по складу центральный", CONFIG["commands"], CATALOG, None, TODAY)
    assert full.period.start == date(2026, 11, 1) and full.options == ["filter=склад:Центральный склад"]
    assert parse("магазин на абая", CONFIG["commands"], CATALOG, board.command, TODAY).options == ["filter=склад:Магазин на Абая"]
