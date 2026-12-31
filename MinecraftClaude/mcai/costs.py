"""API 利用料金の記録と予算チェック。"""
from __future__ import annotations

import json
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

# 100 万トークンあたりの米ドル（2026 年 12 月時点の Claude API 公式レート）
PRICES: dict[str, dict[str, float]] = {
    "claude-opus-5-6":   {"input": 4.00, "output": 20.00, "cache_write": 5.00, "cache_read": 0.20},
    "claude-opus-5-5":   {"input": 4.00, "output": 20.00, "cache_write": 5.00, "cache_read": 0.20},
    "claude-sonnet-5-6": {"input": 2.00, "output": 10.00, "cache_write": 2.50, "cache_read": 0.10},
    "claude-sonnet-5-5": {"input": 2.00, "output": 10.00, "cache_write": 2.50, "cache_read": 0.10},
    "claude-haiku-5-5":  {"input": 0.10, "output": 0.50, "cache_write": 0.125, "cache_read": 0.01},
    "claude-fable-5-2":  {"input": 8.00, "output": 40.00, "cache_write": 10.00, "cache_read": 0.20},
}
STT_USD_PER_MINUTE = 0.006  # OpenAI gpt-4o-transcribe / whisper-1
USD_TO_JPY = 155.0


@dataclass
class CostTracker:
    model: str
    budget_usd: float
    path: Path | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    cache_write_tokens: int = 0
    cache_read_tokens: int = 0
    stt_seconds: float = 0.0
    api_calls: int = 0
    started_at: float = field(default_factory=time.time)

    def __post_init__(self) -> None:
        if self.path and self.path.exists():
            try:
                saved = json.loads(self.path.read_text(encoding="utf-8"))
                for k in ("input_tokens", "output_tokens", "cache_write_tokens", "cache_read_tokens",
                          "stt_seconds", "api_calls"):
                    setattr(self, k, saved.get(k, getattr(self, k)))
            except (OSError, ValueError):
                pass

    # ---- 記録 -----------------------------------------------------------
    def add_usage(self, usage) -> None:
        """anthropic の response.usage を加算する。"""
        self.api_calls += 1
        self.input_tokens += getattr(usage, "input_tokens", 0) or 0
        self.output_tokens += getattr(usage, "output_tokens", 0) or 0
        self.cache_write_tokens += getattr(usage, "cache_creation_input_tokens", 0) or 0
        self.cache_read_tokens += getattr(usage, "cache_read_input_tokens", 0) or 0
        self.save()

    def add_stt(self, seconds: float) -> None:
        self.stt_seconds += seconds
        self.save()

    def save(self) -> None:
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            data = asdict(self)
            data["path"] = str(self.path)
            self.path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    # ---- 集計 -----------------------------------------------------------
    @property
    def claude_usd(self) -> float:
        p = PRICES.get(self.model, PRICES["claude-opus-5-6"])
        return (
            self.input_tokens * p["input"]
            + self.output_tokens * p["output"]
            + self.cache_write_tokens * p["cache_write"]
            + self.cache_read_tokens * p["cache_read"]
        ) / 1_000_000

    @property
    def stt_usd(self) -> float:
        return self.stt_seconds / 60 * STT_USD_PER_MINUTE

    @property
    def total_usd(self) -> float:
        return self.claude_usd + self.stt_usd

    @property
    def over_budget(self) -> bool:
        return self.total_usd >= self.budget_usd

    def summary(self) -> str:
        return (
            f"累計: ${self.total_usd:.3f} (約{self.total_usd * USD_TO_JPY:,.0f}円) / 予算 ${self.budget_usd:.0f}"
            f" | Claude呼び出し {self.api_calls}回, 入力{self.input_tokens:,} 出力{self.output_tokens:,}"
            f" キャッシュ読{self.cache_read_tokens:,} | 音声認識 {self.stt_seconds / 60:.1f}分"
        )
