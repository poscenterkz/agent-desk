"""Проверка на слух: фразы произносит синтезатор, программа должна понять их так же, как написанный текст.

Запуск: python check_speech.py папка (записи готовит make_phrases.py). В программу синтезатор не входит.
"""
import json
import sys
from collections import Counter
from pathlib import Path

from app import load_config
from catalog import Catalog, Item
from phrase import parse
from speech import Listener, read_wav
from windows import window_action

NAMES = {"склад": ["Центральный склад", "Магазин на Абая", "Магазин 1", "Магазин 2"],
         "группа": ["Бытовая химия", "Бакалея", "Сигареты", "Напитки", "Молочная продукция", "Хлеб"],
         "товар": ["Сахар весовой", "Сигареты Parliament Aqua", "Coca-Cola 0,5 л"],
         "контрагент": ["ТОО Ромашка", "ИП Иванов"], "сотрудник": ["Иванова Алия"]}

folder = Path(sys.argv[1]).resolve()
commands = load_config()["commands"]
catalog = Catalog([Item(kind, name, name) for kind, names in NAMES.items() for name in names])


def understood(text: str, kind: str):
    if action := window_action(text):
        return action
    try:
        return parse(text, commands, catalog, commands[0] if kind == "tune" else None)
    except ValueError as error:
        return str(error)


listener = Listener()
good, total = Counter(), Counter()
for item in json.loads((folder / "phrases.json").read_text(encoding="utf-8")):
    sound = read_wav(str(folder / item["file"]))
    heard = " ".join(listener.feed(sound) + listener.flush())
    wanted, got = understood(item["text"], item["kind"]), understood(heard, item["kind"])
    if wanted is None or isinstance(wanted, str) and not window_action(item["text"]):
        sys.exit(f"Ошибка в самой проверке: {item['text']}: {wanted}")
    ok = got == wanted
    for key in (item["voice"], "Открыть" if item["kind"] == "open" else "Настроить"):
        total[key] += 1
        good[key] += ok
    if not ok:
        result = "молчит" if got is None else str(got) if isinstance(got, str) else "ДРУГОЕ ДЕЙСТВИЕ"
        print(f"НЕ ПОНЯЛ {item['voice'][6:-7]} | {item['text']} | услышано: {heard} | {result}")
for key in total:
    print(f"ИТОГ {key}: {good[key]} из {total[key]}")
