import json
import time
from types import SimpleNamespace

from mcai.costs import CostTracker


def usage(out=0, inp=0, cache_read=0, cache_write=0):
    return SimpleNamespace(input_tokens=inp, output_tokens=out, cache_creation_input_tokens=cache_write,
                           cache_read_input_tokens=cache_read)


def test_daily_budget_in_yen(tmp_path):
    c = CostTracker("claude-opus-5-6", budget_usd=60, path=tmp_path / "c.json", daily_budget_jpy=2000, usd_to_jpy=155)
    assert c.today_jpy == 0 and not c.over_budget
    # 出力 50 万トークン = 10 ドル = 1,550 円 → まだ OK
    c.add_usage(usage(out=500_000))
    assert round(c.today_jpy) == 1550
    assert not c.over_daily_budget
    # さらに 20 万トークン = 4 ドル → 合計 2,170 円 → 1 日上限に到達、全期間はまだ
    c.add_usage(usage(out=200_000))
    assert c.over_daily_budget and not c.over_total_budget and c.over_budget
    assert "今日: 約2,170円" in c.summary()


def test_daily_total_persists_and_only_counts_today(tmp_path):
    path = tmp_path / "c.json"
    c = CostTracker("claude-opus-5-6", 60, path=path, daily_budget_jpy=2000)
    c.add_usage(usage(out=100_000))
    c.add_stt(120)  # 2 分 = 0.012 ドル
    # 昨日の分を追加しても今日の額には含まれない
    c.daily["2000-01-01"] = {"input_tokens": 0, "output_tokens": 10_000_000, "cache_write_tokens": 0,
                             "cache_read_tokens": 0, "stt_seconds": 0, "api_calls": 1}
    c.save()
    c2 = CostTracker("claude-opus-5-6", 60, path=path, daily_budget_jpy=2000)
    assert c2.daily[time.strftime("%Y-%m-%d")]["output_tokens"] == 100_000
    assert round(c2.today_usd, 4) == round(2.0 + 0.012, 4)
    assert not c2.over_daily_budget
    data = json.loads(path.read_text(encoding="utf-8"))
    assert "today_jpy" in data and "daily" in data


def test_no_daily_limit_when_zero(tmp_path):
    c = CostTracker("claude-opus-5-6", 60, daily_budget_jpy=0)
    c.add_usage(usage(out=2_000_000))  # 40 ドル
    assert not c.over_daily_budget and not c.over_total_budget
    c.add_usage(usage(out=1_000_000))  # 合計 60 ドル
    assert c.over_total_budget
