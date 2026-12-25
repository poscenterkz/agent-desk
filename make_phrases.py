"""Готовит записи команд для check_speech.py: разные голоса Piper, лёгкий шум, часть команд с периодом."""
import io
import json
import sys
import wave
from pathlib import Path

import numpy as np
from piper import PiperVoice

folder, name, models = Path(sys.argv[1]), sys.argv[2], sys.argv[3:]
folder.mkdir(parents=True, exist_ok=True)
config = json.loads((Path(__file__).parent / "commands.json").read_text(encoding="utf-8"))
PERIODS = ["за декабрь", "за сегодня", "за прошлую неделю", "за двадцать пятое ноября",
           "с первого по десятое декабря", "за вчера", "за прошлый месяц"]
noise = np.random.default_rng(1)
items = []
for model in models:
    voice = PiperVoice.load(model)
    for number, command in enumerate(config["commands"]):
        for phrase in command["phrases"][:2]:
            period = PERIODS[len(items) % len(PERIODS)] if command.get("period") else ""
            text = f"{name}, {phrase} {period}".strip()
            raw = io.BytesIO()
            with wave.open(raw, "wb") as sound:
                voice.synthesize_wav(text + ".", sound)
            raw.seek(0)
            with wave.open(raw) as sound:
                rate = sound.getframerate()
                data = np.frombuffer(sound.readframes(sound.getnframes()), np.int16).astype(np.float32)
            count = int(len(data) * 16000 / rate)
            data = np.interp(np.arange(count) * rate / 16000, np.arange(len(data)), data)
            data = np.concatenate([np.zeros(8000), data, np.zeros(16000)])
            data = data * 0.3 + noise.normal(0, 0.03 * np.abs(data).max() * 0.3, len(data))
            item = {"file": f"{len(items)}.wav", "id": command["id"], "text": text, "period": period,
                    "voice": Path(model).stem}
            with wave.open(str(folder / item["file"]), "wb") as sound:
                sound.setnchannels(1)
                sound.setsampwidth(2)
                sound.setframerate(16000)
                sound.writeframes(np.clip(data, -32768, 32767).astype(np.int16).tobytes())
            items.append(item)
(folder / "phrases.json").write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
