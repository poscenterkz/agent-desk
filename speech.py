"""Распознавание речи: ждём, пока человек договорит, и разбираем фразу целиком. Без интернета."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import numpy as np

BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
RATE = 16000
WINDOW = 512
BEFORE = int(0.35 * RATE)  # запас перед фразой, иначе теряется начало слова «Уан»


class Listener:
    def __init__(self) -> None:
        import sherpa_onnx
        os.chdir(BASE)  # относительные пути: папка пользователя может называться по-русски
        self.recognizer = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(
            model="model/model.int8.onnx", tokens="model/tokens.txt",
            num_threads=max(1, min(4, (os.cpu_count() or 2) // 2)))
        config = sherpa_onnx.VadModelConfig()
        config.silero_vad.model = "model/silero_vad.onnx"
        config.silero_vad.threshold = 0.4
        config.silero_vad.min_silence_duration = 0.5
        config.silero_vad.min_speech_duration = 0.15
        config.silero_vad.max_speech_duration = 12
        config.sample_rate = RATE
        self.vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=60)
        self.rest = np.zeros(0, np.float32)
        self.history = np.zeros(0, np.float32)
        self.passed = 0  # сколько отсчётов уже отдано детектору речи

    def feed(self, samples: np.ndarray) -> list[str]:
        """Принимает кусок звука, возвращает законченные фразы."""
        self.rest = np.concatenate([self.rest, samples])
        texts = []
        while len(self.rest) >= WINDOW:
            window, self.rest = self.rest[:WINDOW], self.rest[WINDOW:]
            self.vad.accept_waveform(window)
            self.passed += WINDOW
            self.history = np.concatenate([self.history, window])[-20 * RATE:]
            texts += self._finished()
        return texts

    def flush(self) -> list[str]:
        self.vad.flush()
        return self._finished()

    def _finished(self) -> list[str]:
        texts = []
        while not self.vad.empty():
            segment = self.vad.front
            sound = np.array(segment.samples, np.float32)
            first = segment.start - (self.passed - len(self.history))
            before = self.history[max(0, first - BEFORE):max(0, first)]
            self.vad.pop()
            text = self.recognize(np.concatenate([before, sound]))
            if text:
                texts.append(text)
        return texts

    def recognize(self, sound: np.ndarray) -> str:
        peak = float(np.abs(sound).max(initial=0))
        if 0 < peak < 0.5:
            sound = sound * min(0.5 / peak, 20)  # тихий микрофон
        stream = self.recognizer.create_stream()
        stream.accept_waveform(RATE, sound)
        self.recognizer.decode_stream(stream)
        return stream.result.text.strip()


def read_wav(path: str) -> np.ndarray:
    import wave
    with wave.open(path, "rb") as sound:
        if (sound.getframerate(), sound.getnchannels(), sound.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("Нужна запись 16 кГц, моно, 16 бит")
        return np.frombuffer(sound.readframes(sound.getnframes()), np.int16).astype(np.float32) / 32768
