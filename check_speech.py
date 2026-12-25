"""Проверка на слух: команды произносит синтезатор, программа должна понять и команду, и период.

Запуск: python check_speech.py папка (записи готовит make_phrases.py). В программу синтезатор не входит.
"""
import json
import sys
import time
from collections import Counter
from datetime import date
from pathlib import Path

from app import load_config
from speech import RATE, Listener, read_wav
from understand import after_wake_word, parse_period, understand

folder = Path(sys.argv[1]).resolve()
config, today = load_config(), date.today()
listener = Listener()
good, total = Counter(), Counter()
spent = sound_seconds = 0.0
for item in json.loads((folder / "phrases.json").read_text(encoding="utf-8")):
    sound = read_wav(str(folder / item["file"]))
    started = time.perf_counter()
    heard = " ".join(listener.feed(sound) + listener.flush())
    spent += time.perf_counter() - started
    sound_seconds += len(sound) / RATE
    command = after_wake_word(heard, config["wake_words"])
    try:
        request = understand(command, config["commands"], today) if command else None
    except ValueError:
        request = None
    ok = request is not None and request.command["id"] == item["id"]
    if ok and item["period"]:
        ok = request.period == parse_period(item["period"], today)
    total[item["voice"]] += 1
    good[item["voice"]] += ok
    if not ok:
        print(f"НЕ ПОНЯЛ  {item['voice']}  сказано: {item['text']}  |  услышано: {heard}")
for voice in total:
    print(f"{voice}: {good[voice]} из {total[voice]}")
print(f"Понято {sum(good.values())} из {sum(total.values())}, на секунду звука {spent / sound_seconds:.2f} с")
