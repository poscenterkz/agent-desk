"""Окно помощника. Запуск: python app.py, для проверки без микрофона: python app.py --text"""
from __future__ import annotations

import json
import os
import queue
import sys
import threading
from pathlib import Path

from assistant import Assistant
from bridge import OneBridge
from speech import BASE, RATE, Listener, read_wav

DATA = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "OneVoice"


def load_config() -> dict:
    own = DATA / "commands.json"
    return json.loads((own if own.exists() else BASE / "commands.json").read_text(encoding="utf-8"))


class Microphone(threading.Thread):
    def __init__(self, on_text, on_status) -> None:
        super().__init__(daemon=True)
        self.on_text, self.on_status = on_text, on_status

    def run(self) -> None:
        try:
            import numpy as np
            import sounddevice
            listener = Listener()
            blocks: queue.Queue[bytes] = queue.Queue()
            with sounddevice.RawInputStream(samplerate=RATE, blocksize=1600, dtype="int16", channels=1,
                                            callback=lambda data, *_: blocks.put(bytes(data))):
                self.on_status("Слушаю. Скажите, например: продажи за декабрь")
                while True:
                    sound = np.frombuffer(blocks.get(), np.int16).astype(np.float32) / 32768
                    for text in listener.feed(sound):
                        self.on_text(text)
        except Exception as error:  # noqa: BLE001 - показываем причину в окне
            self.on_status(f"Микрофон не работает: {error}")


def run_window() -> None:
    import tkinter as tk

    jobs: queue.Queue[str] = queue.Queue()
    lines: queue.Queue[str] = queue.Queue()
    heard: queue.Queue[str] = queue.Queue()
    listening = threading.Event()
    listening.set()

    def on_text(text: str) -> None:
        if listening.is_set():
            heard.put(text)
            jobs.put(text)

    assistant = Assistant(load_config(), OneBridge(DATA), lambda _, text: lines.put(text))

    def worker() -> None:
        while True:
            try:
                assistant.hear(jobs.get())
            except Exception as error:  # noqa: BLE001 - помощник не должен падать от одной команды
                lines.put(f"Ошибка: {error}")

    root = tk.Tk()
    root.title("One")
    root.attributes("-topmost", True)
    root.resizable(False, False)
    status = tk.StringVar(value="Загружаюсь…")
    last = tk.StringVar()
    switch = tk.StringVar(value="Не слушать")

    def toggle() -> None:
        if listening.is_set():
            listening.clear()
            switch.set("Слушать")
            lines.put("Не слушаю.")
        else:
            listening.set()
            switch.set("Не слушать")
            lines.put("Слушаю.")

    tk.Button(root, textvariable=switch, font=("Segoe UI", 12), width=18, command=toggle).pack(padx=12, pady=(12, 6))
    tk.Label(root, textvariable=status, font=("Segoe UI", 10), wraplength=300).pack(padx=12, pady=(0, 4))
    tk.Label(root, textvariable=last, font=("Segoe UI", 9), fg="gray", wraplength=300).pack(padx=12, pady=(0, 12))

    def refresh() -> None:
        while not lines.empty():
            status.set(lines.get())
        while not heard.empty():
            last.set(f"Слышу: {heard.get()}")
        root.after(100, refresh)

    threading.Thread(target=worker, daemon=True).start()
    Microphone(on_text, lines.put).start()
    refresh()
    root.mainloop()


def run_text() -> None:
    assistant = Assistant(load_config(), OneBridge(DATA), lambda _, text: print("One:", text))
    print("Пишите команды, например: продажи за декабрь")
    for line in sys.stdin:
        assistant.hear(line)


def self_test(path: str) -> None:
    """Проверка собранной программы: распознаёт готовую запись, есть ли звук и окно."""
    import sounddevice  # noqa: F401
    import tkinter  # noqa: F401
    sound = read_wav(path)
    listener = Listener()
    if not listener.feed(sound) + listener.flush():
        sys.exit("Запись не распознана")


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test(sys.argv[-1])
    elif "--text" in sys.argv:
        run_text()
    else:
        run_window()
