"""Готовит записи команд для check_speech.py синтезатором Piper."""
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

folder, voice, wake = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
folder.mkdir(parents=True, exist_ok=True)
config = json.loads((Path(__file__).parent / "commands.json").read_text(encoding="utf-8"))
items = []
for command in config["commands"]:
    for phrase in command["phrases"][:2]:
        items.append({"file": f"{len(items)}.wav", "id": command["id"], "text": f"{wake}, покажи {phrase}."})
for item in items:
    raw = folder / "raw.wav"
    subprocess.run([sys.executable, "-m", "piper", "-m", voice, "-f", str(raw)],
                   input=item["text"].encode("utf-8"), check=True, capture_output=True)
    with wave.open(str(raw)) as sound:
        rate = sound.getframerate()
        data = np.frombuffer(sound.readframes(sound.getnframes()), np.int16).astype(np.float32)
    count = int(len(data) * 16000 / rate)
    data = np.interp(np.arange(count) * rate / 16000, np.arange(len(data)), data)
    data = np.concatenate([np.zeros(4000), data, np.zeros(8000)]).astype(np.int16)
    with wave.open(str(folder / item["file"]), "wb") as sound:
        sound.setnchannels(1)
        sound.setsampwidth(2)
        sound.setframerate(16000)
        sound.writeframes(data.tobytes())
(folder / "phrases.json").write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
