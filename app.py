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
from understand import vocabulary

BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
DATA = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "OneVoice"
RATE = 16000


def load_config() -> dict:
    own = DATA / "commands.json"
    return json.loads((own if own.exists() else BASE / "commands.json").read_text(encoding="utf-8"))


def make_recognizer(config: dict):
    from vosk import KaldiRecognizer, Model
    grammar = json.dumps(vocabulary(config) + ["[unk]"], ensure_ascii=False)
    return KaldiRecognizer(Model(str(BASE / "model")), RATE, grammar)


def text_of(result: str) -> str:
    return json.loads(result).get("text", "").replace("[unk]", " ").strip()


def recognize_wav(recognizer, path: str) -> str:
    """Разбор готовой записи, нужен для проверки сборки без микрофона."""
    import wave
    with wave.open(path, "rb") as sound:
        if (sound.getframerate(), sound.getnchannels(), sound.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("Нужна запись 16 кГц, моно, 16 бит")
        parts = []
        while data := sound.readframes(4000):
            if recognizer.AcceptWaveform(data):
                parts.append(text_of(recognizer.Result()))
        parts.append(text_of(recognizer.FinalResult()))
    return " ".join(part for part in parts if part)


class Microphone(threading.Thread):
    def __init__(self, config: dict, on_text, on_problem) -> None:
        super().__init__(daemon=True)
        self.config, self.on_text, self.on_problem = config, on_text, on_problem

    def run(self) -> None:
        try:
            import sounddevice
            recognizer = make_recognizer(self.config)
            blocks: queue.Queue[bytes] = queue.Queue()
            with sounddevice.RawInputStream(samplerate=RATE, blocksize=4000, dtype="int16", channels=1,
                                            callback=lambda data, *_: blocks.put(bytes(data))):
                while True:
                    block = blocks.get()
                    if recognizer.AcceptWaveform(block):
                        text = text_of(recognizer.Result())
                        if text:
                            self.on_text(text)
        except Exception as error:  # noqa: BLE001 - показываем причину в окне
            self.on_problem(f"Микрофон не работает: {error}")


def run_window() -> None:
    import tkinter as tk

    config = load_config()
    jobs: queue.Queue = queue.Queue()
    lines: queue.Queue[str] = queue.Queue()
    microphone = Microphone(config, lambda t: jobs.put(("hear", t)), lines.put)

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
    status = tk.StringVar(value="Скажите «Уан» или нажмите кнопку")
    tk.Button(root, text="Говорите", font=("Segoe UI", 14), width=18,
              command=lambda: jobs.put(("listen", ""))).pack(padx=12, pady=(12, 6))
    tk.Label(root, textvariable=status, font=("Segoe UI", 10), wraplength=260).pack(padx=12, pady=(0, 12))

    def refresh() -> None:
        while not lines.empty():
            status.set(lines.get())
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


def self_test() -> None:
    """Проверка собранной программы: на месте ли модель, звук и окно."""
    import sounddevice  # noqa: F401
    import tkinter  # noqa: F401
    recognizer = make_recognizer(load_config())
    recognizer.AcceptWaveform(bytes(RATE * 2))
    recognizer.FinalResult()


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        self_test()
    elif "--text" in sys.argv:
        run_text()
    else:
        run_window()
