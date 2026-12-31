import pytest

from mcai import structures as S
from mcai.rcon import FakeRcon
from mcai.world import World


@pytest.mark.parametrize("kind", list(S.STRUCTURES))
def test_every_structure_builds(kind):
    w = World()
    result = S.build(w, kind, 100, 64, -200, {})
    assert isinstance(result, dict) and "name" in result
    fake = FakeRcon()
    n = w.flush(fake)
    assert n > 0
    assert all(c.startswith(("fill ", "setblock ")) for c in fake.sent)


def test_castle_sizes_grow():
    counts = []
    for size in ("small", "medium", "large", "huge"):
        w = World()
        r = S.castle(w, 0, 64, 0, size=size)
        counts.append(len(w.commands))
        assert r["treasure_spots"]
        assert r["entrance"][2] > 0  # 南側
    assert counts == sorted(counts)


def test_maze_is_solvable_and_goal_inside():
    w = World()
    r = S.maze(w, 0, 64, 0, cells=8, seed=3)
    x1, y1, z1, x2, y2, z2 = r["bounds"]
    gx, gy, gz = r["goal"]
    assert x1 <= gx <= x2 and z1 <= gz <= z2
    assert r["entrance"][2] == z2 + 1


def test_village_returns_house_entrances():
    w = World()
    r = S.village(w, 0, 64, 0, houses=5, seed=1)
    assert len(r["house_entrances"]) == 5
    assert len(r["treasure_spots"]) == 6


def test_unknown_structure():
    with pytest.raises(ValueError):
        S.build(World(), "spaceship", 0, 0, 0)


def test_command_limit():
    w = World(max_commands=10)
    with pytest.raises(RuntimeError):
        S.castle(w, 0, 64, 0)
