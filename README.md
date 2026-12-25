# One Voice

Голосовые команды для POSCENTER ONE. Программа слушает микрофон, разбирает команду и передаёт её открытой ONE. Работает без интернета и без подписок.

Пример: «Уан, продажи за декабрь», «Уан, что заканчивается», «Уан, открой кассовые смены».

- `commands.json`: команды и варианты фраз. Свой файл можно положить в `%LOCALAPPDATA%\OneVoice\commands.json`.
- `understand.py`: разбор команды и периода.
- `bridge.py`: обмен с ONE через файлы в `%LOCALAPPDATA%\OneVoice`.
- `app.py`: окно и микрофон. `python app.py --text` запускает проверку без микрофона.

Готовую программу собирает GitHub Actions: вкладка Actions, последняя сборка, файл OneVoice.

Распознавание речи: [Vosk](https://alphacephei.com/vosk/), модель `vosk-model-small-ru-0.22`, лицензия Apache 2.0.
