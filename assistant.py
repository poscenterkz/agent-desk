"""Логика помощника отдельно от окна и микрофона, чтобы её можно было проверить без них."""
from __future__ import annotations

import time
from collections.abc import Callable
from datetime import date

from understand import UnknownDate, after_wake_word, normalize, understand

LISTEN_SECONDS = 7


class Assistant:
    def __init__(self, config: dict, bridge, say: Callable[[str, str], None],
                 clock: Callable[[], float] = time.monotonic,
                 today: Callable[[], date] = date.today) -> None:
        self.config, self.bridge, self.say = config, bridge, say
        self.clock, self.today = clock, today
        self.listening_until = float("-inf")

    def listen(self) -> None:
        """Обратились по имени или нажали кнопку: следующая фраза считается командой."""
        self.listening_until = self.clock() + LISTEN_SECONDS
        self.say("listening", "Слушаю.")

    def hear(self, text: str) -> None:
        text = normalize(text)
        if not text:
            return
        command_text = after_wake_word(text, self.config["wake_words"])
        if command_text is None:
            if self.clock() > self.listening_until:
                return
            command_text = text
        elif not command_text:
            self.listen()
            return
        self.listening_until = float("-inf")
        self.execute(command_text)

    def execute(self, text: str) -> None:
        try:
            request = understand(text, self.config["commands"], self.today())
        except UnknownDate:
            self.say("bad_date", "Такой даты нет. Повторите, пожалуйста.")
            return
        if request is None:
            self.say("unknown", "Не понял команду. Повторите, пожалуйста.")
            return
        done, message = self.bridge.wait(self.bridge.send(request))
        if not done:
            self.say("error", message or "Не получилось открыть.")
            return
        title = request.command["title"]
        if request.period:
            title += " " + request.period.label
        self.say("done", message or f"{title} на экране.")
