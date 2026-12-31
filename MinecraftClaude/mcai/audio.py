"""マイクからの録音。プッシュトゥトーク（キーを押している間）と、ハンズフリー（声を検知）。"""
from __future__ import annotations

import logging
import queue
import time

import numpy as np

from .stt import SAMPLE_RATE

log = logging.getLogger("mcai.audio")


def list_input_devices() -> list[str]:
    import sounddevice as sd

    out = []
    for i, d in enumerate(sd.query_devices()):
        if d.get("max_input_channels", 0) > 0:
            out.append(f"[{i}] {d['name']}")
    return out


class Recorder:
    def __init__(self, device=None, sample_rate: int = SAMPLE_RATE, push_to_talk_key: str = "right ctrl",
                 hands_free: bool = False, silence_seconds: float = 1.2, max_seconds: float = 20.0):
        self.device = device
        self.sample_rate = sample_rate
        self.key = push_to_talk_key
        self.hands_free = hands_free
        self.silence_seconds = silence_seconds
        self.max_seconds = max_seconds
        self._q: queue.Queue[np.ndarray] = queue.Queue()
        self.noise_floor = 300.0

    # ---- 低レベル -------------------------------------------------------
    def _callback(self, indata, _frames, _time, status):
        if status:
            log.debug("audio status: %s", status)
        self._q.put(indata[:, 0].copy())

    def _stream(self):
        import sounddevice as sd

        return sd.InputStream(samplerate=self.sample_rate, channels=1, dtype="int16", device=self.device,
                              blocksize=int(self.sample_rate * 0.05), callback=self._callback)

    def _drain(self) -> None:
        while not self._q.empty():
            self._q.get_nowait()

    @staticmethod
    def _rms(chunk: np.ndarray) -> float:
        return float(np.sqrt(np.mean(chunk.astype(np.float32) ** 2))) if len(chunk) else 0.0

    def calibrate(self, seconds: float = 1.0) -> None:
        """周りの騒音の大きさを測る（ハンズフリー用）。"""
        levels = []
        with self._stream():
            self._drain()
            end = time.time() + seconds
            while time.time() < end:
                try:
                    levels.append(self._rms(self._q.get(timeout=0.5)))
                except queue.Empty:
                    pass
        if levels:
            self.noise_floor = max(150.0, float(np.percentile(levels, 90)))
        log.info("騒音レベル: %.0f", self.noise_floor)

    # ---- 録音 -------------------------------------------------------------
    def record(self) -> np.ndarray | None:
        """1 回分の発言を録音して int16 配列で返す。何も話されなければ None。"""
        return self._record_hands_free() if self.hands_free else self._record_push_to_talk()

    def _record_push_to_talk(self) -> np.ndarray | None:
        import keyboard

        print(f"  🎤 [{self.key}] キーを押しながら話してね（終わったら離す）")
        keyboard.wait(self.key)
        chunks: list[np.ndarray] = []
        with self._stream():
            self._drain()
            start = time.time()
            while keyboard.is_pressed(self.key) and time.time() - start < self.max_seconds:
                try:
                    chunks.append(self._q.get(timeout=0.2))
                except queue.Empty:
                    pass
            # キーを離した直後の分も少し拾う
            end = time.time() + 0.25
            while time.time() < end:
                try:
                    chunks.append(self._q.get(timeout=0.1))
                except queue.Empty:
                    break
        if not chunks:
            return None
        audio = np.concatenate(chunks)
        if len(audio) < self.sample_rate * 0.4:
            return None
        return audio

    def _record_hands_free(self) -> np.ndarray | None:
        threshold = self.noise_floor * 2.5
        print("  🎤 話しかけてね（聞いています）")
        chunks: list[np.ndarray] = []
        speaking = False
        last_voice = 0.0
        start = 0.0
        with self._stream():
            self._drain()
            while True:
                try:
                    chunk = self._q.get(timeout=1.0)
                except queue.Empty:
                    continue
                level = self._rms(chunk)
                now = time.time()
                if not speaking:
                    if level > threshold:
                        speaking = True
                        start = now
                        last_voice = now
                        chunks.append(chunk)
                    else:
                        # 直前の少しの音声を残しておく（語頭が切れないように）
                        chunks.append(chunk)
                        chunks = chunks[-6:]
                else:
                    chunks.append(chunk)
                    if level > threshold:
                        last_voice = now
                    if now - last_voice > self.silence_seconds or now - start > self.max_seconds:
                        break
        audio = np.concatenate(chunks)
        if len(audio) < self.sample_rate * 0.5:
            return None
        return audio
