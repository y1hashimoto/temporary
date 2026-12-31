from mcai.rcon import FakeRcon, decode_packet, encode_packet
from mcai.world import FILL_LIMIT, Box, World, norm_block, split_box


def test_norm_block():
    assert norm_block("stone") == "minecraft:stone"
    assert norm_block("minecraft:stone") == "minecraft:stone"
    assert norm_block("oak_stairs[facing=north]") == "minecraft:oak_stairs[facing=north]"
    assert norm_block("chest{Items:[]}") == "minecraft:chest{Items:[]}"


def test_split_box_respects_limit():
    boxes = list(split_box(Box(0, 0, 0, 199, 99, 199)))
    assert all(b.volume <= FILL_LIMIT for b in boxes)
    assert sum(b.volume for b in boxes) == 200 * 100 * 200


def test_fill_generates_commands_and_flushes():
    w = World()
    w.fill(0, 64, 0, 9, 64, 9, "stone")
    w.set(1, 65, 1, "torch")
    fake = FakeRcon()
    n = w.flush(fake)
    assert n == 2
    assert fake.sent[0] == "fill 0 64 0 9 64 9 minecraft:stone"
    assert fake.sent[1] == "setblock 1 65 1 minecraft:torch"
    assert w.commands == []


def test_y_clamped():
    w = World()
    w.set(0, 500, 0, "stone")
    assert w.commands == []
    w.fill(0, -100, 0, 0, -60, 0, "stone")
    assert w.commands == ["fill 0 -64 0 0 -60 0 minecraft:stone"]


def test_cylinder_and_sphere_touch_expected_blocks():
    w = World()
    w.cylinder(0, 0, 9, 0, 3, "stone")
    # 半径 3 の円板は 29 ブロック前後、高さ 10
    assert 250 <= w.blocks_touched <= 400
    w2 = World()
    w2.sphere(0, 50, 0, 4, "glass", hollow=True)
    assert all(c.startswith("fill ") for c in w2.commands)


def test_rcon_packet_roundtrip():
    raw = encode_packet(42, 2, "say こんにちは")
    rid, ptype, payload = decode_packet(raw[4:])
    assert (rid, ptype, payload) == (42, 2, "say こんにちは")
