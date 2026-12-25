import json
import sys
import subprocess
import threading
import time
from datetime import date
from pathlib import Path

import pytest

from assistant import Assistant
from bridge import OneBridge
from windows import OneWindow, window_action

CONFIG = json.loads((Path(__file__).parent / "commands.json").read_text(encoding="utf-8"))


class FakeOne(threading.Thread):
    """Ведёт себя как ONE: забирает команду, удаляет файл и отвечает."""
    def __init__(self, folder, reply="OK"):
        super().__init__(daemon=True)
        self.folder, self.reply, self.got = folder, reply, None

    def run(self):
        path = self.folder / "command.txt"
        for _ in range(300):
            if path.exists():
                self.got = path.read_text(encoding="utf-8").split("\n")
                path.unlink()
                (self.folder / "answer.txt").write_text(f"{self.reply}\n{self.got[0]}\n", encoding="utf-8")
                return
            time.sleep(0.01)


def make(folder):
    said = []
    bot = Assistant(CONFIG, OneBridge(folder), lambda kind, text: said.append((kind, text)), today=lambda: date(2026, 12, 25))
    return bot, said


def run(bot, folder, text, reply="OK"):
    one = FakeOne(folder, reply); one.start()
    bot.hear(text); one.join()
    return [line for line in one.got[1:] if line]


def test_open_then_adjust(tmp_path):
    (tmp_path / "catalog.txt").write_text("\ufeffсклад\tid-1\tЦентральный\nгруппа\tid-2\tБакалея\n", encoding="utf-8")
    bot, said = make(tmp_path)
    assert run(bot, tmp_path, "продажи за декабрь") == ["sales", "report", "20261201", "20261231"]
    assert run(bot, tmp_path, "только группы по складу центральный") == ["tune", "tune", "level=groups", "filter=склад:id-1"]
    assert run(bot, tmp_path, "за ноябрь") == ["tune", "tune", "20261101", "20261130"]
    assert said[1] == ("done", "Продажи и валовая прибыль, Центральный.")


def test_new_catalog_is_noticed(tmp_path):
    bot, _ = make(tmp_path)
    assert not bot.bridge.catalog().items
    (tmp_path / "catalog.txt").write_text("группа\tid-2\tБакалея\n", encoding="utf-8")
    assert run(bot, tmp_path, "остатки бакалея") == ["stock", "report", "filter=группа:id-2"]


def test_talk_and_wrong_date(tmp_path):
    bot, said = make(tmp_path)
    bot.hear("за ноябрь"); bot.hear("привет как дела у тебя")
    assert said == [] and not (tmp_path / "command.txt").exists()
    bot.hear("продажи за тридцать первое ноября")
    assert said == [("bad_date", "Такой даты нет.")]


def test_one_closed_or_refused(tmp_path):
    bot, said = make(tmp_path)
    original = bot.bridge.wait
    bot.bridge.wait = lambda number: original(number, pickup=0.3)
    bot.hear("покажи остатки")
    assert said[-1] == ("error", "ONE не отвечает. Откройте программу.")
    assert not (tmp_path / "command.txt").exists()
    run(bot, tmp_path, "покажи остатки", "ERROR")
    assert said[-1][0] == "error"


@pytest.mark.parametrize("text, action", [
    ("закрыть все внутренние окна", "close_all"), ("закрой все окна", "close_all"), ("закрой всё", "close_all"),
    ("Закрой окно.", "close"), ("закрой отчет", "close"), ("следующее окно", "next"), ("предыдущее окно", "previous"),
    ("сверни программу", "minimize"), ("разверни программу", "restore"), ("распечатай отчет", "print"),
    ("закрой смену", None), ("закрой кассу", None), ("сверни группы", None), ("продажи за декабрь", None),
    ("закройте дверь", None), ("все товары", None), ("открой кассу", None),
])
def test_window_commands(text, action):
    assert window_action(text) == action


def test_after_close_all_report_is_forgotten(tmp_path):
    bot, said = make(tmp_path)
    done = []
    bot.do_window = lambda action: done.append(action) or "Все окна закрыты."
    run(bot, tmp_path, "продажи за декабрь")
    bot.hear("закрой все окна"); bot.hear("за ноябрь")
    assert done == ["close_all"] and said[-1] == ("done", "Все окна закрыты.")


FAKE_ONE = """
import sys, tkinter as tk
root = tk.Tk(); root.title(sys.argv[1]); root.geometry("300x200")
parts = [tk.Frame(root, width=50, height=20) for _ in range(5)]
for part in parts: part.pack()
def close(_):
    if parts: parts.pop().destroy()
    open(sys.argv[2], "w").write(str(len(parts)))
root.bind("<Control-F4>", close); root.after(60000, root.destroy); root.mainloop()
"""


@pytest.mark.skipif(sys.platform != "win32", reason="нужны окна Windows")
def test_close_all_on_real_windows(tmp_path):
    """Вместо ONE окно с пятью частями. Второе окно, «Конфигуратор», остаётся нетронутым."""
    script = tmp_path / "fake.py"
    script.write_text(FAKE_ONE, encoding="utf-8")
    one, other = tmp_path / "one.txt", tmp_path / "other.txt"
    started = [subprocess.Popen([sys.executable, str(script), title, str(path)])
               for title, path in (("POSCENTER ONE", one), ("Конфигуратор - ONE", other))]
    try:
        time.sleep(5)
        OneWindow((Path(sys.executable).name.lower(),)).do("close_all")
        assert one.read_text() == "0" and not other.exists()
    finally:
        for process in started:
            process.kill()
