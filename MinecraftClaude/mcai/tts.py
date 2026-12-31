"""音声合成（読み上げ）。VOICEVOX（無料・ローカル）を基本に、Windows 標準音声にも対応。"""
from __future__ import annotations

import io
import logging
import re
import wave

import numpy as np

log = logging.getLogger("mcai.tts")

_REPLACEMENTS = [
    ("Minecraft", "マインクラフト"), ("minecraft", "マインクラフト"), ("OK", "オッケー"), ("ok", "オッケー"),
]
_STRIP = re.compile(r"[*#_`>\[\]{}|\\~^<>]")


def clean_for_speech(text: str) -> str:
    for a, b in _REPLACEMENTS:
        text = text.replace(a, b)
    text = _STRIP.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def play_wav_bytes(data: bytes) -> None:
    import sounddevice as sd

    with wave.open(io.BytesIO(data), "rb") as wf:
        rate = wf.getframerate()
        ch = wf.getnchannels()
        width = wf.getsampwidth()
        frames = wf.readframes(wf.getnframes())
    dtype = {1: np.int8, 2: np.int16, 4: np.int32}[width]
    audio = np.frombuffer(frames, dtype=dtype)
    if ch > 1:
        audio = audio.reshape(-1, ch)
    sd.play(audio, rate)
    sd.wait()


class VoicevoxTTS:
    def __init__(self, url: str = "http://127.0.0.1:50021", speaker: int = 3, speed: float = 1.05):
        import requests

        self.url = url.rstrip("/")
        self.speaker = speaker
        self.speed = speed
        self._s = requests.Session()
        r = self._s.get(f"{self.url}/version", timeout=5)
        r.raise_for_status()
        log.info("VOICEVOX %s に接続", r.text.strip())

    def synthesize(self, text: str) -> bytes:
        q = self._s.post(f"{self.url}/audio_query", params={"text": text, "speaker": self.speaker}, timeout=30)
        q.raise_for_status()
        query = q.json()
        query["speedScale"] = self.speed
        query["outputSamplingRate"] = 24000
        r = self._s.post(f"{self.url}/synthesis", params={"speaker": self.speaker}, json=query, timeout=60)
        r.raise_for_status()
        return r.content

    def speak(self, text: str) -> None:
        text = clean_for_speech(text)
        if not text:
            return
        # 長い文は句点で区切って順に話す（待ち時間を短く）
        parts = [p for p in re.split(r"(?<=[。！？!?])", text) if p.strip()]
        for part in parts:
            play_wav_bytes(self.synthesize(part))


class SapiTTS:
    """Windows 標準の音声（pyttsx3）。VOICEVOX がない時の代替。"""

    def __init__(self, rate: int = 170):
        import pyttsx3

        self.engine = pyttsx3.init()
        self.engine.setProperty("rate", rate)
        for v in self.engine.getProperty("voices"):
            if "ja" in (v.id or "").lower() or "haruka" in (v.name or "").lower() or "japanese" in (v.name or "").lower():
                self.engine.setProperty("voice", v.id)
                break

    def speak(self, text: str) -> None:
        text = clean_for_speech(text)
        if text:
            self.engine.say(text)
            self.engine.runAndWait()


class PrintTTS:
    def speak(self, text: str) -> None:
        print(f"[読み上げ] {text}")


def make_tts(backend: str, **kwargs):
    if backend == "voicevox":
        try:
            return VoicevoxTTS(kwargs.get("url", "http://127.0.0.1:50021"), kwargs.get("speaker", 3), kwargs.get("speed", 1.05))
        except Exception as e:  # noqa: BLE001
            log.warning("VOICEVOX に接続できません (%s)。VOICEVOX を起動してください。Windows 標準音声を試します。", e)
            backend = "sapi"
    if backend == "sapi":
        try:
            return SapiTTS()
        except Exception as e:  # noqa: BLE001
            log.warning("Windows 音声も使えません (%s)。文字で表示します。", e)
    return PrintTTS()
