"""音声認識（文字起こし）。OpenAI の API か、ローカルの faster-whisper を使う。"""
from __future__ import annotations

import io
import logging
import wave

import numpy as np

log = logging.getLogger("mcai.stt")

SAMPLE_RATE = 16000
# 認識精度を上げるためのヒント（よく出てくる言葉）
VOCAB_PROMPT = (
    "マインクラフト、お城、お家、村、街、塔、橋、迷路、ピラミッド、虹、噴水、宝箱、宝探し、ヒント、"
    "ダイヤモンド、エメラルド、クリーパー、ゾンビ、エンダーマン、クリエイティブ、テレポート、"
    "つくって、建てて、おいて、見つけた、どこ、もっと大きく、ピンク、氷、お菓子の家、ドラゴン、ロボット"
)


def pcm_to_wav_bytes(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> bytes:
    if audio.dtype != np.int16:
        audio = np.clip(audio * 32767, -32768, 32767).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(audio.tobytes())
    return buf.getvalue()


class Transcriber:
    def __init__(self, backend: str, openai_api_key: str = "", model: str = "gpt-4o-transcribe",
                 local_model: str = "large-v3-turbo"):
        self.backend = backend
        self.openai_api_key = openai_api_key
        self.model = model
        self._local = None
        if backend == "openai" and not openai_api_key:
            raise ValueError("stt_backend が openai ですが OPENAI_API_KEY がありません")
        if backend == "local":
            from faster_whisper import WhisperModel  # 遅延 import（インストールは任意）

            log.info("faster-whisper %s を読み込み中...", local_model)
            try:
                self._local = WhisperModel(local_model, device="cuda", compute_type="float16")
            except Exception:  # noqa: BLE001 - GPU がなければ CPU
                self._local = WhisperModel(local_model, device="cpu", compute_type="int8")

    def transcribe(self, audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> str:
        if self.backend == "openai":
            return self._transcribe_openai(pcm_to_wav_bytes(audio, sample_rate))
        if self.backend == "local":
            return self._transcribe_local(audio, sample_rate)
        raise ValueError(f"不明な stt_backend: {self.backend}")

    def _transcribe_openai(self, wav: bytes) -> str:
        import requests

        resp = requests.post(
            "https://api.openai.com/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {self.openai_api_key}"},
            files={"file": ("speech.wav", wav, "audio/wav")},
            data={"model": self.model, "language": "ja", "prompt": VOCAB_PROMPT, "response_format": "json"},
            timeout=60,
        )
        if resp.status_code != 200:
            raise RuntimeError(f"音声認識 API エラー {resp.status_code}: {resp.text[:200]}")
        return (resp.json().get("text") or "").strip()

    def _transcribe_local(self, audio: np.ndarray, sample_rate: int) -> str:
        assert self._local is not None
        samples = audio.astype(np.float32) / 32768.0 if audio.dtype == np.int16 else audio.astype(np.float32)
        segments, _info = self._local.transcribe(samples, language="ja", beam_size=5, initial_prompt=VOCAB_PROMPT,
                                                 vad_filter=True)
        return "".join(s.text for s in segments).strip()
