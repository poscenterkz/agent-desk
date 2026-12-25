"""Логика помощника отдельно от окна и микрофона, чтобы её можно было проверить без них."""
from __future__ import annotations

from collections.abc import Callable
from datetime import date

from phrase import parse
from understand import UnknownDate
from windows import WindowProblem, run, window_action


class Assistant:
    def __init__(self, config: dict, bridge, say: Callable[[str, str], None],
                 today: Callable[[], date] = date.today,
                 do_window: Callable[[str], str] = run) -> None:
        self.config, self.bridge, self.say, self.today = config, bridge, say, today
        self.do_window = do_window
        self.opened: dict | None = None  # команда, которой открыт отчёт: его можно дальше настраивать голосом

    def hear(self, text: str) -> None:
        if action := window_action(text):
            try:
                self.say("done", self.do_window(action))
            except WindowProblem as problem:
                self.say("error", str(problem))
            if action == "close_all":
                self.opened = None
            return
        try:
            request = parse(text, self.config["commands"], self.bridge.catalog(), self.opened, self.today())
        except UnknownDate:
            self.say("bad_date", "Такой даты нет.")
            return
        except ValueError as problem:  # название не нашлось или подходит несколько
            self.say("not_found", str(problem))
            return
        if request is None:
            return
        done, message = self.bridge.wait(self.bridge.send(request))
        if not done:
            if message.startswith("Отчёт закрыт"):
                self.opened = None
            self.say("error", message or "Не получилось открыть.")
            return
        if request.command:
            adjustable = request.command["kind"] in ("report", "journal") or request.command.get("period")
            self.opened = request.command if adjustable else None
        title = [(request.command or self.opened or {}).get("title", "Готово")]
        if request.period:
            title.append(request.period.label)
        title += request.names
        self.say("done", ", ".join(title) + "." + (f" {message}" if message else ""))
