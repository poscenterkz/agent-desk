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


def make(folder, now=None):
    said, now = [], now or [0.0]
    bot = Assistant(CONFIG, OneBridge(folder), lambda kind, text: said.append((kind, text)),
                    clock=lambda: now[0], today=lambda: date(2026, 12, 25))
    return bot, said, now


def test_full_path(tmp_path):
    bot, said, _ = make(tmp_path)
    one = FakeOne(tmp_path); one.start()
    bot.hear("уан дай мне продажи за декабрь"); one.join()
    assert one.got[1:5] == ["sales", "report", "20261201", "20261231"]
    assert said == [("done", "Продажи и валовая прибыль за декабрь на экране.")]


def test_name_first_then_command(tmp_path):
    bot, said, _ = make(tmp_path)
    one = FakeOne(tmp_path); one.start()
    bot.hear("уан"); bot.hear("открой журнал кассовых смен"); one.join()
    assert [kind for kind, _ in said] == ["listening", "done"] and one.got[1] == "shifts"


def test_talk_nearby_is_ignored(tmp_path):
    bot, said, now = make(tmp_path)
    bot.hear("сколько мы продали вчера")
    bot.listen(); now[0] = 60; bot.hear("продажи за сегодня")
    assert [kind for kind, _ in said] == ["listening"] and not (tmp_path / "command.txt").exists()


def test_not_understood(tmp_path):
    bot, said, _ = make(tmp_path)
    bot.hear("уан продажи за тридцать первое ноября"); bot.hear("уан привет")
    assert [kind for kind, _ in said] == ["bad_date", "unknown"]


def test_one_closed_or_refused(tmp_path):
    bot, said, _ = make(tmp_path)
    original = bot.bridge.wait
    bot.bridge.wait = lambda number: original(number, pickup=0.3)
    bot.hear("уан покажи остатки")
    assert said[-1] == ("error", "ONE не отвечает. Откройте программу.")
    assert not (tmp_path / "command.txt").exists()
    one = FakeOne(tmp_path, "ERROR"); one.start()
    bot.hear("уан покажи остатки"); one.join()
    assert said[-1][0] == "error"
