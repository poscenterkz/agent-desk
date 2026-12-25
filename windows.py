"""Общие команды для окон ONE: закрыть всё, закрыть одно, переключить, свернуть, печать.

Работает обычными клавишами 1С. Перед каждым нажатием проверяем, что впереди именно ONE, чтобы не закрыть чужое окно.
"""
from __future__ import annotations

import re
import time
from difflib import SequenceMatcher

from words import normalize

_CLOSE = r"(?:закро\w*|закры\w*)"
ACTIONS = {
    "close_all": rf"{_CLOSE} вс[её](?: внутренн\w*)?(?: открыт\w*)?(?: ок(?:на|но|он))?|{_CLOSE} (?:внутренн\w* )?окна",
    "close": rf"{_CLOSE}(?: это| этот| текущ\w*| активн\w*)? (?:окно|отчет|журнал|список|документ)",
    "next": r"(?:следующ\w*|друг\w*) окно", "previous": r"(?:предыдущ\w*|прошл\w*) окно",
    "minimize": r"сверн\w* (?:программ\w*|уан|ван|one|один эс)", "restore": r"(?:разверн\w*|покажи) (?:программ\w*|уан|ван|one)",
    "print": r"(?:печать|распечата\w*|напечата\w*|(?:на|отправ\w* на) печать)(?: отчет\w*)?",
}
_SAMPLES = {"закрой все окна": "close_all", "закрыть все окна": "close_all", "закрой все внутренние окна": "close_all",
            "закрыть все внутренние окна": "close_all", "закрой окно": "close", "закрыть окно": "close",
            "следующее окно": "next", "предыдущее окно": "previous", "сверни программу": "minimize",
            "разверни программу": "restore", "распечатай": "print"}
DONE = {"close_all": "Все окна закрыты.", "close": "Окно закрыто.", "next": "Следующее окно.",
        "previous": "Предыдущее окно.", "minimize": "ONE свёрнута.", "restore": "ONE на экране.", "print": "Печать."}


def window_action(text: str) -> str | None:
    text = re.sub(r"^(?:пожалуйста|давай|а|ну) | пожалуйста$", "", normalize(text)) if text else ""
    for name, pattern in ACTIONS.items():
        if re.fullmatch(pattern, text):
            return name
    glued = text.replace(" ", "")
    ratio, sample = max((SequenceMatcher(None, glued, s.replace(" ", ""), autojunk=False).ratio(), s) for s in _SAMPLES)
    return _SAMPLES[sample] if ratio >= 0.88 else None


class WindowProblem(RuntimeError):
    pass


CONTROL, SHIFT, F4, F6, P = 0x11, 0x10, 0x73, 0x75, 0x50


class OneWindow:
    """Главное окно ONE. Конфигуратор и другие программы не трогаем."""

    def __init__(self, programs: tuple[str, ...] = ("1cv8.exe",)) -> None:
        import ctypes
        from ctypes import wintypes
        self.c, self.w, self.programs = ctypes, wintypes, programs
        self.user = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self.callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        for name in ("GetForegroundWindow", "GetWindow", "GetAncestor"):
            getattr(self.user, name).restype = wintypes.HWND
        self.user.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
        self.user.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
        self.user.EnumWindows.argtypes = [self.callback, wintypes.LPARAM]
        self.user.EnumChildWindows.argtypes = [wintypes.HWND, self.callback, wintypes.LPARAM]
        self.user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        self.user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        self.user.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        for name in ("IsWindowVisible", "IsWindowEnabled", "IsIconic", "SetForegroundWindow"):
            getattr(self.user, name).argtypes = [wintypes.HWND]
        self.kernel.OpenProcess.restype = wintypes.HANDLE
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self.kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                           ctypes.POINTER(wintypes.DWORD)]
        self.window = self._find()

    def _title(self, window) -> str:
        text = self.c.create_unicode_buffer(512)
        self.user.GetWindowTextW(window, text, 512)
        return text.value

    def _program(self, window) -> str:
        process = self.w.DWORD()
        self.user.GetWindowThreadProcessId(window, self.c.byref(process))
        handle = self.kernel.OpenProcess(0x1000, False, process.value)
        if not handle:
            return ""
        path, size = self.c.create_unicode_buffer(1024), self.w.DWORD(1024)
        self.kernel.QueryFullProcessImageNameW(handle, 0, path, self.c.byref(size))
        self.kernel.CloseHandle(handle)
        return path.value.rsplit("\\", 1)[-1].lower()

    def _find(self):
        found = []

        def look(window, _):  # окна приходят в порядке сверху вниз, берём верхнее
            title = self._title(window) if self.user.IsWindowVisible(window) and not self.user.GetWindow(window, 4) else ""
            if title and "конфигуратор" not in title.lower() and self._program(window) in self.programs:
                found.append(window)
                return False
            return True

        self.user.EnumWindows(self.callback(look), 0)
        if not found:
            raise WindowProblem("ONE не открыта.")
        return found[0]

    def _front(self) -> bool:
        return self.user.GetAncestor(self.user.GetForegroundWindow(), 3) == self.window

    def bring(self) -> None:
        if self.user.IsIconic(self.window):
            self.user.ShowWindow(self.window, 9)
        for _ in range(10):
            if self._front():
                return
            # Windows разрешает менять переднее окно только после нажатия клавиши; эта клавиша ничего не значит
            self.user.keybd_event(0xE8, 0, 0, 0)
            self.user.keybd_event(0xE8, 0, 2, 0)
            self.user.SetForegroundWindow(self.window)
            time.sleep(0.05)
        raise WindowProblem("Не получилось переключиться на ONE. Щёлкните по её окну.")

    def busy(self) -> bool:
        """Открыт вопрос или окно, которое не даёт работать с остальными."""
        return not self.user.IsWindowEnabled(self.window)

    def press(self, *keys: int) -> None:
        if self.busy():
            raise WindowProblem("ONE ждёт ответа в открытом окне.")
        if not self._front():
            raise WindowProblem("Впереди другая программа, остановился.")
        for key in keys:
            self.user.keybd_event(key, 0, 0, 0)
        for key in reversed(keys):
            self.user.keybd_event(key, 0, 2, 0)

    def inside(self) -> int:
        count = [0]

        def add(*_):
            count[0] += 1
            return True

        self.user.EnumChildWindows(self.window, self.callback(add), 0)
        return count[0]

    def close_all(self) -> None:
        for _ in range(60):
            before = self.inside()
            self.press(CONTROL, F4)
            for _ in range(16):  # даём окну до 0,8 секунды закрыться
                time.sleep(0.05)
                if self.busy():
                    raise WindowProblem("ONE спрашивает про незакрытое окно. Ответьте и повторите.")
                if self.inside() != before:
                    break
            else:
                return  # ничего не изменилось, значит закрывать больше нечего

    def do(self, action: str) -> None:
        if action == "minimize":
            self.user.ShowWindow(self.window, 6)
            return
        self.bring()
        if action == "close_all":
            self.close_all()
        elif action == "close":
            self.press(CONTROL, F4)
        elif action == "next":
            self.press(CONTROL, F6)
        elif action == "previous":
            self.press(CONTROL, SHIFT, F6)
        elif action == "print":
            self.press(CONTROL, P)


def run(action: str) -> str:
    OneWindow().do(action)
    return DONE[action]
