import json
from datetime import date
from pathlib import Path

import pytest

from understand import (
    UnknownDate,
    after_wake_word,
    parse_period,
    understand,
)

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
    request = understand(text, CONFIG["commands"], TODAY)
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
    request = understand(text, CONFIG["commands"], TODAY)
    assert request.command["id"] == command and request.period is None


def test_unknown_phrase_and_wrong_date():
    assert understand("какая сегодня погода", CONFIG["commands"], TODAY) is None
    with pytest.raises(UnknownDate):
        understand("продажи за тридцать первое ноября", CONFIG["commands"], TODAY)


def test_wake_word():
    names = CONFIG
    assert after_wake_word("Уан, дай продажи", names) == "дай продажи"
    assert after_wake_word("дай продажи", names) is None
    assert after_wake_word("диван привезли", names) is None


def test_every_phrase_opens_its_own_command():
    for command in CONFIG["commands"]:
        for phrase in command["phrases"]:
            assert understand("покажи " + phrase, CONFIG["commands"], TODAY).command["id"] == command["id"]


@pytest.mark.parametrize("heard, command", [
    ("покажи продажи поставщикам", "sales_suppliers"), ("покажи продажи кассира", "sales_staff"),
    ("покажи расходные кассовая ордера", "cash_out"), ("покажи движение по банку", "bank"),
    ("покажи товара без цен", "no_price"), ("покажи минуса остатки", "negative"),
    ("покажи перемещение", "transfers"), ("покажи открой кассы", "cashier"),
])
def test_endings_heard_wrong(heard, command):
    """Настоящие ошибки распознавания из проверки на слух."""
    assert understand(heard, CONFIG["commands"], TODAY).command["id"] == command


@pytest.mark.parametrize("heard", ["уан продажи", "Ван, продажи", "вон продажи", "one продажи", "у ан продажи", "фон продажи", "план продажи"])
def test_wake_word_spelled_differently(heard):
    assert after_wake_word(heard, CONFIG) == "продажи"


@pytest.mark.parametrize("heard", ["он продажи закрыл", "она продажи закрыла", "диван продажи", "она сказала остатки посмотреть", "он пошел в кассу", "продажи за декабрь",
                                   "там товары без цен лежат на полке", "план работы на завтра"])
def test_not_a_wake_word(heard):
    assert after_wake_word(heard, CONFIG) is None


def test_similar_word_is_accepted():
    assert understand("номинклатура", CONFIG["commands"], TODAY).command["id"] == "goods"


@pytest.mark.parametrize("heard, command", [
    ("средничек за прошлую неделю", "receipt_stats"), ("прайслист", "price_list"),
    ("расходные кассовые ардера", "cash_out"), ("приходный кассовые ордеры завчера", "cash_in"),
])
def test_glued_and_misheard(heard, command):
    assert understand(heard, CONFIG["commands"], TODAY).command["id"] == command
