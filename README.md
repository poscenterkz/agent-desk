# One Voice

Голосовые команды для POSCENTER ONE. Программа слушает микрофон, разбирает команду и передаёт её открытой ONE. Работает без интернета и без подписок.

Пример: «Уан, продажи за декабрь», «Уан, что заканчивается», «Уан, открой кассовые смены».

- `commands.json`: команды и варианты фраз. Свой файл можно положить в `%LOCALAPPDATA%\OneVoice\commands.json`.
- `understand.py`: разбор команды и периода.
- `bridge.py`: обмен с ONE через файлы в `%LOCALAPPDATA%\OneVoice`.
- `app.py`: окно и микрофон. `python app.py --text` запускает проверку без микрофона.

Готовую программу собирает GitHub Actions: вкладка Actions, последняя сборка, файл OneVoice.

Распознавание речи: `speech.py`, модель [GigaAM v3](https://github.com/salute-developers/GigaAM) (MIT) через [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0), конец фразы определяет Silero VAD (MIT).
