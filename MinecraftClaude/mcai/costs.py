"""API 利用料金の記録と予算チェック（全期間の上限と 1 日あたりの上限）。"""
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
DEFAULT_USD_TO_JPY = 155.0

_TOKEN_KEYS = ("input_tokens", "output_tokens", "cache_write_tokens", "cache_read_tokens")


def _empty_day() -> dict[str, float]:
    return {k: 0 for k in _TOKEN_KEYS} | {"stt_seconds": 0.0, "api_calls": 0}


@dataclass
class CostTracker:
    model: str
    budget_usd: float
    path: Path | None = None
    daily_budget_jpy: float = 0.0          # 0 なら 1 日上限なし
    usd_to_jpy: float = DEFAULT_USD_TO_JPY
    input_tokens: int = 0
    output_tokens: int = 0
    cache_write_tokens: int = 0
    cache_read_tokens: int = 0
    stt_seconds: float = 0.0
    api_calls: int = 0
    daily: dict[str, dict[str, float]] = field(default_factory=dict)
    started_at: float = field(default_factory=time.time)

    def __post_init__(self) -> None:
        if self.path and self.path.exists():
            try:
                saved = json.loads(self.path.read_text(encoding="utf-8"))
                for k in _TOKEN_KEYS + ("stt_seconds", "api_calls"):
                    setattr(self, k, saved.get(k, getattr(self, k)))
                self.daily = saved.get("daily", {}) or {}
            except (OSError, ValueError):
                pass

    # ---- 記録 -----------------------------------------------------------
    @staticmethod
    def today() -> str:
        return time.strftime("%Y-%m-%d")

    def _day(self) -> dict[str, float]:
        return self.daily.setdefault(self.today(), _empty_day())

    def add_usage(self, usage) -> None:
        """anthropic の response.usage を加算する。"""
        day = self._day()
        delta = {
            "input_tokens": getattr(usage, "input_tokens", 0) or 0,
            "output_tokens": getattr(usage, "output_tokens", 0) or 0,
            "cache_write_tokens": getattr(usage, "cache_creation_input_tokens", 0) or 0,
            "cache_read_tokens": getattr(usage, "cache_read_input_tokens", 0) or 0,
        }
        for k, v in delta.items():
            setattr(self, k, getattr(self, k) + v)
            day[k] += v
        self.api_calls += 1
        day["api_calls"] += 1
        self.save()

    def add_stt(self, seconds: float) -> None:
        self.stt_seconds += seconds
        self._day()["stt_seconds"] += seconds
        self.save()

    def save(self) -> None:
        if self.path:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            data = asdict(self)
            data["path"] = str(self.path)
            data["total_usd"] = round(self.total_usd, 4)
            data["today_jpy"] = round(self.today_jpy)
            self.path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    # ---- 集計 -----------------------------------------------------------
    def _claude_usd(self, t: dict[str, float]) -> float:
        p = PRICES.get(self.model, PRICES["claude-opus-5-6"])
        return (
            t["input_tokens"] * p["input"]
            + t["output_tokens"] * p["output"]
            + t["cache_write_tokens"] * p["cache_write"]
            + t["cache_read_tokens"] * p["cache_read"]
        ) / 1_000_000

    @property
    def claude_usd(self) -> float:
        return self._claude_usd({k: getattr(self, k) for k in _TOKEN_KEYS})

    @property
    def stt_usd(self) -> float:
        return self.stt_seconds / 60 * STT_USD_PER_MINUTE

    @property
    def total_usd(self) -> float:
        return self.claude_usd + self.stt_usd

    @property
    def total_jpy(self) -> float:
        return self.total_usd * self.usd_to_jpy

    @property
    def today_usd(self) -> float:
        day = self.daily.get(self.today())
        if not day:
            return 0.0
        return self._claude_usd(day) + day["stt_seconds"] / 60 * STT_USD_PER_MINUTE

    @property
    def today_jpy(self) -> float:
        return self.today_usd * self.usd_to_jpy

    @property
    def over_total_budget(self) -> bool:
        return self.total_usd >= self.budget_usd

    @property
    def over_daily_budget(self) -> bool:
        return self.daily_budget_jpy > 0 and self.today_jpy >= self.daily_budget_jpy

    @property
    def over_budget(self) -> bool:
        return self.over_total_budget or self.over_daily_budget

    def summary(self) -> str:
        daily = f" / 1日上限 {self.daily_budget_jpy:,.0f}円" if self.daily_budget_jpy > 0 else ""
        return (
            f"今日: 約{self.today_jpy:,.0f}円{daily} | 累計: ${self.total_usd:.3f} (約{self.total_jpy:,.0f}円)"
            f" / 予算 ${self.budget_usd:.0f} | Claude呼び出し {self.api_calls}回"
            f" (入力{self.input_tokens:,} 出力{self.output_tokens:,} キャッシュ読{self.cache_read_tokens:,})"
            f" | 音声認識 {self.stt_seconds / 60:.1f}分"
        )
