import pytest

from mcai import structures
from mcai.game import GameState, run_build_code
from mcai.rcon import FakeRcon
from mcai.world import World


def make_rcon():
    fake = FakeRcon()
    fake.responses["data get entity Taro Pos"] = "Taro has the following entity data: [10.5d, 64.0d, -20.3d]"
    fake.responses["data get entity Taro Rotation"] = "Taro has the following entity data: [0.0f, 10.0f]"
    fake.responses["data get entity Taro Dimension"] = 'Taro has the following entity data: "minecraft:overworld"'
    return fake


def test_player_position_and_facing():
    g = GameState("Taro")
    pos = g.player_position(make_rcon())
    assert (pos["x"], pos["y"], pos["z"]) == (10, 64, -21)
    assert pos["ground_y"] == 63
    assert pos["facing"] == "south"
    assert g.spot_in_front(pos, 10) == (10, 63, -11)


def test_missing_player_raises():
    fake = FakeRcon()
    fake.responses["data get entity"] = "No entity was found"
    with pytest.raises(RuntimeError):
        GameState("Taro").player_position(fake)


def test_forbidden_commands_blocked():
    g = GameState("Taro")
    fake = FakeRcon()
    assert "使えません" in g.safe_command(fake, "/stop")
    assert "使えません" in g.safe_command(fake, "op Taro")
    assert "使えません" in g.safe_command(fake, "kill Taro")
    g.safe_command(fake, "/time set day")
    assert fake.sent == ["time set day"]


def test_place_treasure_nbt_modern_and_legacy():
    fake = FakeRcon()
    g = GameState("Taro")
    g.place_treasure(fake, 1, 64, 2, "海賊の宝", "北の塔", [{"id": "diamond", "count": 3}], hidden=True)
    assert fake.sent[0] == 'setblock 1 64 2 minecraft:chest{Items:[{Slot:0b,id:"minecraft:diamond",count:3}]} replace'
    assert fake.sent[1] == "setblock 1 65 2 minecraft:grass_block"
    g2 = GameState("Taro", legacy_nbt=True)
    g2.place_treasure(FakeRcon(), 1, 64, 2, "x", "y", [{"id": "gold_ingot", "count": 2}])
    assert g2._item_nbt(0, {"id": "gold_ingot", "count": 2}) == '{Slot:0b,id:"minecraft:gold_ingot",Count:2b}'


def test_check_treasures_detects_found():
    fake = make_rcon()
    g = GameState("Taro")
    g.place_treasure(fake, 20, 64, -21, "宝", "東", [{"id": "cake", "count": 1}])
    fake.responses["data get block 20 64 -21 Items"] = "Block at 20, 64, -21 has the following block data: [{Slot:0b,id:\"minecraft:cake\",count:1}]"
    rep = g.check_treasures(fake)
    assert rep[0]["found"] is False and rep[0]["distance"] == 10 and rep[0]["direction"] == "東"
    fake.responses["data get block 20 64 -21 Items"] = "Block at 20, 64, -21 has the following block data: []"
    rep = g.check_treasures(fake)
    assert rep[0]["found"] is True and rep[0].get("just_found")


def test_celebrate_sends_title_and_fireworks():
    fake = make_rcon()
    GameState("Taro").celebrate(fake, "やったね！")
    assert any(c.startswith("title Taro title") for c in fake.sent)
    assert sum(c.startswith("summon minecraft:firework_rocket") for c in fake.sent) == 5


def test_run_build_code_sandbox():
    w = World()
    code = """
lib.flatten(w, ox, oy, oz, radius=5)
for i in range(3):
    w.set(ox + i, oy + 1, oz, 'red_wool')
result['top'] = (ox, oy + 1, oz)
"""
    res = run_build_code(code, w, structures, (0, 64, 0))
    assert res["top"] == (0, 65, 0)
    assert len(w.commands) == 6
    with pytest.raises(ValueError):
        run_build_code("import os", World(), structures, (0, 0, 0))
    with pytest.raises(Exception):
        run_build_code("open('x')", World(), structures, (0, 0, 0))


def test_state_save_and_load(tmp_path):
    fake = FakeRcon()
    g = GameState("Taro")
    g.place_treasure(fake, 1, 64, 2, "海賊の宝", "北の塔", [{"id": "diamond", "count": 3}])
    g.structures.append({"name": "お城", "kind": "castle", "center": (0, 63, 30), "info": {}})
    path = tmp_path / "state.json"
    g.save(path)
    g2 = GameState.load(path, "Taro")
    assert len(g2.treasures) == 1 and g2.treasures[0].name == "海賊の宝" and not g2.treasures[0].found
    assert g2.structures[0]["name"] == "お城"
    t = g2.place_treasure(fake, 5, 64, 5, "二つ目", "", [])
    assert t.id == 2
    assert GameState.load(tmp_path / "missing.json", "Taro").treasures == []
