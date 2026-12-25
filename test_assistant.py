import json
import threading
import time
from datetime import date
from pathlib import Path

from assistant import Assistant
from bridge import OneBridge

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
