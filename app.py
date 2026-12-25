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
                self.on_status("Скажите «Уан» или нажмите кнопку")
                while True:
                    sound = np.frombuffer(blocks.get(), np.int16).astype(np.float32) / 32768
                    for text in listener.feed(sound):
                        self.on_text(text)
        except Exception as error:  # noqa: BLE001 - показываем причину в окне
            self.on_status(f"Микрофон не работает: {error}")


def run_window() -> None:
    import tkinter as tk

    config = load_config()
    jobs: queue.Queue = queue.Queue()
    lines: queue.Queue[str] = queue.Queue()
    heard: queue.Queue[str] = queue.Queue()

    def on_text(text: str) -> None:
        heard.put(text)
        jobs.put(("hear", text))

    microphone = Microphone(on_text, lines.put)

    assistant = Assistant(config, OneBridge(DATA), lambda _, text: lines.put(text))

    def worker() -> None:
        while True:
            action, value = jobs.get()
            try:
                assistant.listen() if action == "listen" else assistant.hear(value)
            except Exception as error:  # noqa: BLE001 - помощник не должен падать от одной команды
                lines.put(f"Ошибка: {error}")

    root = tk.Tk()
    root.title("One")
    root.attributes("-topmost", True)
    root.resizable(False, False)
    status = tk.StringVar(value="Загружаюсь…")
    last = tk.StringVar()
    tk.Button(root, text="Говорите", font=("Segoe UI", 14), width=18,
              command=lambda: jobs.put(("listen", ""))).pack(padx=12, pady=(12, 6))
    tk.Label(root, textvariable=status, font=("Segoe UI", 10), wraplength=260).pack(padx=12, pady=(0, 4))
    tk.Label(root, textvariable=last, font=("Segoe UI", 9), fg="gray", wraplength=260).pack(padx=12, pady=(0, 12))

    def refresh() -> None:
        while not lines.empty():
            status.set(lines.get())
        while not heard.empty():
            last.set(f"Слышу: {heard.get()}")
        root.after(100, refresh)

    threading.Thread(target=worker, daemon=True).start()
    microphone.start()
    refresh()
    root.mainloop()


def run_text() -> None:
    assistant = Assistant(load_config(), OneBridge(DATA), lambda _, text: print("One:", text))
    print("Пишите команды, например: уан дай продажи за декабрь")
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
