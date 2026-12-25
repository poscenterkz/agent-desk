"""Связь с открытой ONE через два файла в папке пользователя. Сеть и порты не нужны.

command.txt пишет эта программа, ONE читает его раз в секунду и удаляет.
Строки: номер, команда (tune: настроить открытый отчёт), вид, начало и конец периода, дальше настройки ключ=значение.
answer.txt пишет ONE: первая строка OK или ERROR, вторая номер команды, третья текст.
catalog.txt пишет ONE при запуске: склады, группы, товары, контрагенты, сотрудники.
"""
from __future__ import annotations

import os
import time
from pathlib import Path

from catalog import Catalog
from phrase import Request


class OneBridge:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)
        self.command = folder / "command.txt"
        self.answer = folder / "answer.txt"
        self.catalog_file = folder / "catalog.txt"
        self.catalog_time = None
        self.goods = Catalog()
        self.number = int(time.time())
        self.clear()

    def catalog(self) -> Catalog:
        """Перечитывает файл, когда ONE его обновила."""
        try:
            changed = self.catalog_file.stat().st_mtime_ns
        except OSError:
            return self.goods
        if changed != self.catalog_time:
            self.goods, self.catalog_time = Catalog.read(self.catalog_file), changed
        return self.goods

    def clear(self) -> None:
        self.command.unlink(missing_ok=True)
        self.answer.unlink(missing_ok=True)

    def send(self, request: Request) -> int:
        self.clear()
        self.number += 1
        command = request.command or {"id": "tune", "kind": "tune"}
        lines = [str(self.number), command["id"], command["kind"]]
        if request.period:
            lines += [request.period.start.strftime("%Y%m%d"), request.period.end.strftime("%Y%m%d")]
        else:
            lines += ["", ""]
        lines += request.options
        temporary = self.command.with_suffix(".tmp")
        temporary.write_text("\n".join(lines) + "\n", encoding="utf-8")
        os.replace(temporary, self.command)
        return self.number

    def wait(self, number: int, timeout: float = 120.0, pickup: float = 5.0) -> tuple[bool, str]:
        """Ждёт ответ. Если ONE не забрала команду за pickup секунд, она закрыта или занята."""
        started = time.monotonic()
        while time.monotonic() - started < timeout:
            try:
                lines = self.answer.read_text(encoding="utf-8-sig").splitlines()
            except (FileNotFoundError, PermissionError):
                lines = []
            if len(lines) >= 2 and lines[1].strip() == str(number):
                self.answer.unlink(missing_ok=True)
                return lines[0].strip() == "OK", " ".join(lines[2:]).strip()
            if self.command.exists() and time.monotonic() - started > pickup:
                self.clear()
                return False, "ONE не отвечает. Откройте программу."
            time.sleep(0.1)
        return False, "ONE не ответила вовремя."
