"""Claude API を呼ばずに Brain のループとツール実行を確認する。"""
from types import SimpleNamespace

from mcai.brain import TOOLS, Brain
from mcai.config import Config
from mcai.costs import CostTracker
from mcai.game import GameState
from mcai.rcon import FakeRcon


def _usage():
    return SimpleNamespace(input_tokens=1000, output_tokens=200, cache_creation_input_tokens=0, cache_read_input_tokens=3000)


def _resp(content, stop_reason):
    return SimpleNamespace(content=content, stop_reason=stop_reason, usage=_usage(), stop_details=None)


def _text(t):
    return SimpleNamespace(type="text", text=t)


def _tool_use(name, inp, tid="tu_1"):
    return SimpleNamespace(type="tool_use", name=name, input=inp, id=tid)


def make_brain(tmp_path, responses):
    cfg = Config(anthropic_api_key="test", player_name="Taro", model="claude-opus-5-6")
    fake = FakeRcon()
    fake.responses["data get entity Taro Pos"] = "Taro has the following entity data: [0.5d, 64.0d, 0.5d]"
    fake.responses["data get entity Taro Rotation"] = "Taro has the following entity data: [0.0f, 0.0f]"
    fake.responses["data get entity Taro Dimension"] = '"minecraft:overworld"'
    game = GameState("Taro")
    costs = CostTracker(cfg.model, budget_usd=60, path=tmp_path / "costs.json")
    brain = Brain(cfg, fake, game, costs, memory_path=tmp_path / "memory.md")
    it = iter(responses)
    brain._create = lambda: next(it)  # type: ignore[method-assign]
    return brain, fake, game, costs


def test_tool_schemas_are_strict():
    for t in TOOLS:
        assert t["strict"] is True
        assert t["input_schema"]["additionalProperties"] is False
        assert set(t["input_schema"]["required"]) == set(t["input_schema"]["properties"])


def test_build_flow_with_tool_loop(tmp_path):
    responses = [
        _resp([_tool_use("get_player_info", {})], "tool_use"),
        _resp([_tool_use("build_structure", {"kind": "tower", "x": 0, "y": 63, "z": 30, "params": {"height": 12}}, "tu_2"),
               _tool_use("celebrate", {"message": "かんせい"}, "tu_3")], "tool_use"),
        _resp([_text("できたよ！南の入口から入ってね。")], "end_turn"),
    ]
    brain, fake, game, costs = make_brain(tmp_path, responses)
    reply = brain.respond("とうをつくって")
    assert reply == "できたよ！南の入口から入ってね。"
    assert len(game.structures) == 1 and game.structures[0]["kind"] == "tower"
    assert any(c.startswith("fill ") for c in fake.sent)
    assert any(c.startswith("title Taro title") for c in fake.sent)
    # 会話履歴: user, assistant, user(tool_result), assistant, user(tool_result x2), assistant
    assert [m["role"] for m in brain.messages] == ["user", "assistant", "user", "assistant", "user", "assistant"]
    assert len(brain.messages[4]["content"]) == 2
    assert costs.api_calls == 3 and costs.total_usd > 0


def test_tool_error_is_returned_to_model(tmp_path):
    responses = [
        _resp([_tool_use("build_structure", {"kind": "castle", "x": 0, "y": 63, "z": 0, "params": {"size": "huge", "bogus": 1}})], "tool_use"),
        _resp([_text("ごめん、やりなおすね")], "end_turn"),
    ]
    brain, fake, game, costs = make_brain(tmp_path, responses)
    brain.respond("おしろ")
    result = brain.messages[2]["content"][0]["content"]
    assert result.startswith("エラー")


def test_budget_stops_calls(tmp_path):
    brain, *_ = make_brain(tmp_path, [])
    brain.costs.output_tokens = 10_000_000  # 200 ドル分
    assert "ここまで" in brain.respond("もっと")


def test_refusal_and_remember(tmp_path):
    responses = [
        _resp([_tool_use("remember", {"note": "名前はタロウ"})], "tool_use"),
        _resp([], "refusal"),
    ]
    brain, fake, game, costs = make_brain(tmp_path, responses)
    reply = brain.respond("ぼくはタロウ")
    assert "ごめんね" in reply
    assert "タロウ" in brain.memory_path.read_text(encoding="utf-8")
