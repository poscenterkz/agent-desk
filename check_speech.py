"""Проверка на слух: каждую команду произносит синтезатор, распознаватель должен её понять.

Запуск: python check_speech.py папка_с_wav. Имя файла: номер.wav, фразы в phrases.json рядом.
Синтезатор нужен только здесь, в программу он не входит.
"""
import json
import sys
from pathlib import Path

from app import load_config, make_recognizer, recognize_wav
from understand import after_wake_word, understand

folder = Path(sys.argv[1])
config = load_config()
recognizer = make_recognizer(config)
good = total = 0
for item in json.loads((folder / "phrases.json").read_text(encoding="utf-8")):
    heard = recognize_wav(recognizer, str(folder / item["file"]))
    recognizer.Reset()
    command = after_wake_word(heard, config["wake_words"])
    request = None
    if command:
        try:
            request = understand(command, config["commands"])
        except ValueError:
            pass
    ok = request is not None and request.command["id"] == item["id"]
    total += 1
    good += ok
    if not ok:
        print(f"НЕ ПОНЯЛ  сказано: {item['text']}  |  услышано: {heard}")
print(f"Понято {good} из {total}")
