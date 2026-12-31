"""設定の読み込み（config.yaml + 環境変数）。"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

import yaml

DEFAULT_CONFIG_PATH = Path(__file__).resolve().parent.parent / "config.yaml"


@dataclass
class Config:
    # --- Claude -------------------------------------------------------
    anthropic_api_key: str = ""
    model: str = "claude-opus-5-6"
    effort: str = "high"             # low / medium / high / xhigh / max
    max_tokens: int = 16000
    budget_usd: float = 60.0         # 全期間の上限(ドル)。超えたら AI 呼び出しを止める（約 1 万円）
    daily_budget_jpy: float = 2000   # 1 日あたりの上限(円)。0 なら上限なし
    usd_to_jpy: float = 155.0        # 円換算レート
    assistant_name: str = "マイン"
    child_name: str = ""             # 空なら AI が聞く

    # --- Minecraft ----------------------------------------------------
    rcon_host: str = "127.0.0.1"
    rcon_port: int = 25575
    rcon_password: str = ""
    player_name: str = ""            # お孫さんのマインクラフト名
    legacy_nbt: bool = False         # 1.20.4 以前のサーバーなら True

    # --- 音声入力 -------------------------------------------------------
    stt_backend: str = "openai"      # openai / local / none(キーボード入力)
    openai_api_key: str = ""
    stt_model: str = "gpt-4o-transcribe"
    local_whisper_model: str = "large-v3-turbo"
    push_to_talk_key: str = "right ctrl"
    hands_free: bool = False         # True なら声を検知して自動で録音
    mic_device: str | int | None = None
    silence_seconds: float = 1.2
    max_record_seconds: float = 20.0

    # --- 音声出力 -------------------------------------------------------
    tts_backend: str = "voicevox"    # voicevox / sapi / none
    voicevox_url: str = "http://127.0.0.1:50021"
    voicevox_speaker: int = 3        # 3 = ずんだもん(ノーマル)
    voicevox_speed: float = 1.05
    show_subtitles: bool = True      # ゲーム内チャットにも表示する

    # --- その他 -----------------------------------------------------------
    memory_file: str = "memory.md"
    log_dir: str = "logs"
    extra: dict = field(default_factory=dict)


def load_config(path: str | Path | None = None) -> Config:
    path = Path(path) if path else DEFAULT_CONFIG_PATH
    data: dict = {}
    if path.exists():
        with open(path, encoding="utf-8") as f:
            data = yaml.safe_load(f) or {}
    cfg = Config()
    for key, value in data.items():
        if hasattr(cfg, key):
            setattr(cfg, key, value)
        else:
            cfg.extra[key] = value
    # 環境変数が優先
    cfg.anthropic_api_key = os.environ.get("ANTHROPIC_API_KEY", cfg.anthropic_api_key)
    cfg.openai_api_key = os.environ.get("OPENAI_API_KEY", cfg.openai_api_key)
    cfg.rcon_password = os.environ.get("MC_RCON_PASSWORD", cfg.rcon_password)
    return cfg
