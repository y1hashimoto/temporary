"""建築物の生成ライブラリ。

すべての関数は (w: World, x, y, z, **params) を受け取る。
(x, y, z) は「地面の高さ y にある建物の中心」。y はプレイヤーが立っている
地面のブロックの座標（足元のブロック）。建物の床は y+1 から始まる。

戻り値は dict で、入口の座標や宝箱を隠すのに向いた場所などを返す。
AI はこの情報を使って「お城の一番上の部屋に宝箱を置こう」などができる。
"""
from __future__ import annotations

import random
from typing import Any, Callable

from .world import World

WOOL_COLORS = [
    "red_wool", "orange_wool", "yellow_wool", "lime_wool", "light_blue_wool", "blue_wool", "purple_wool",
]
HOUSE_WALLS = ["oak_planks", "spruce_planks", "birch_planks", "white_terracotta", "bricks", "stone_bricks"]
HOUSE_ROOFS = ["dark_oak_planks", "spruce_planks", "red_terracotta", "deepslate_tiles", "cobblestone"]
HOUSE_LOGS = ["oak_log", "spruce_log", "dark_oak_log", "birch_log"]

Result = dict[str, Any]


# --------------------------------------------------------------------------
# 共通部品
# --------------------------------------------------------------------------
def flatten(w: World, x: int, y: int, z: int, radius: int = 12, height: int = 30, surface: str = "grass_block") -> Result:
    """建てる場所を平らにする。地面 y を surface に、上を空気にする。"""
    w.clear(x - radius, y + 1, z - radius, x + radius, y + height, z + radius)
    w.fill(x - radius, y, z - radius, x + radius, y, z + radius, surface)
    w.fill(x - radius, y - 4, z - radius, x + radius, y - 1, z + radius, "dirt")
    return {"name": "平らな土地", "center": (x, y, z), "radius": radius}


def battlements(w: World, x1: int, y: int, z1: int, x2: int, z2: int, block: str) -> None:
    """四角形の縁に 1 つおきに凸凹（狭間）を付ける。"""
    x1, x2 = min(x1, x2), max(x1, x2)
    z1, z2 = min(z1, z2), max(z1, z2)
    for x in range(x1, x2 + 1, 2):
        w.set(x, y, z1, block)
        w.set(x, y, z2, block)
    for z in range(z1, z2 + 1, 2):
        w.set(x1, y, z, block)
        w.set(x2, y, z, block)


def ring_battlements(w: World, cx: int, y: int, cz: int, r: float, block: str) -> None:
    """円形の塔の上に 1 つおきの凸凹を付ける。"""
    import math
    n = max(8, int(2 * math.pi * r))
    for i in range(0, n, 2):
        a = 2 * math.pi * i / n
        w.set(round(cx + math.cos(a) * r), y, round(cz + math.sin(a) * r), block)


def flag(w: World, x: int, y: int, z: int, height: int = 4, color: str = "red_wool") -> None:
    w.fill(x, y, z, x, y + height, z, "oak_fence")
    w.fill(x + 1, y + height - 1, z, x + 2, y + height, z, color)


def cone_roof(w: World, cx: int, y: int, cz: int, r: float, block: str) -> None:
    """とんがり屋根。"""
    rr = r + 1
    level = 0
    while rr >= 0:
        w.disk(cx, y + level, cz, rr, block, hollow=rr > 1.5)
        rr -= 0.7
        level += 1
    w.set(cx, y + level, cz, block)


def door(w: World, x: int, y: int, z: int, facing: str = "south", kind: str = "oak_door") -> None:
    w.set(x, y, z, f"{kind}[half=lower,facing={facing}]")
    w.set(x, y + 1, z, f"{kind}[half=upper,facing={facing}]")


def bed(w: World, x: int, y: int, z: int, facing: str = "north", color: str = "red") -> None:
    dz = {"north": -1, "south": 1}.get(facing, 0)
    dx = {"east": 1, "west": -1}.get(facing, 0)
    w.set(x, y, z, f"{color}_bed[part=foot,facing={facing}]")
    w.set(x + dx, y, z + dz, f"{color}_bed[part=head,facing={facing}]")


def lamp_post(w: World, x: int, y: int, z: int, height: int = 3) -> None:
    w.fill(x, y + 1, z, x, y + height, z, "oak_fence")
    w.set(x, y + height + 1, z, "lantern")


# --------------------------------------------------------------------------
# 建物
# --------------------------------------------------------------------------
def house(
    w: World, x: int, y: int, z: int,
    width: int = 7, depth: int = 7, height: int = 4,
    wall: str = "oak_planks", roof: str = "dark_oak_planks", log: str = "oak_log",
    bed_color: str = "red", do_flatten: bool = True,
) -> Result:
    """小さな家。入口は南側（z が大きい側）。"""
    width = max(5, width | 1)   # 奇数に
    depth = max(5, depth | 1)
    height = max(3, height)
    hx, hz = width // 2, depth // 2
    x1, x2, z1, z2 = x - hx, x + hx, z - hz, z + hz
    fy = y + 1  # 床の高さ
    if do_flatten:
        flatten(w, x, y, z, radius=max(hx, hz) + 2, height=height + hx + 4)
    w.fill(x1, y, z1, x2, y, z2, wall if wall != "white_terracotta" else "stone_bricks")  # 土台/床
    w.walls(x1, fy, z1, x2, fy + height - 1, z2, wall)
    for cx, cz in ((x1, z1), (x1, z2), (x2, z1), (x2, z2)):  # 柱
        w.fill(cx, fy, cz, cx, fy + height - 1, cz, log)
    # 窓
    wy = fy + 1
    for wx in range(x1 + 2, x2 - 1, 2):
        w.set(wx, wy, z1, "glass_pane")
        if wx != x:
            w.set(wx, wy, z2, "glass_pane")
    for wz in range(z1 + 2, z2 - 1, 2):
        w.set(x1, wy, wz, "glass_pane")
        w.set(x2, wy, wz, "glass_pane")
    # 入口
    door(w, x, fy, z2, "south")
    w.set(x - 1, fy + 2, z2 + 1, "wall_torch[facing=south]")
    w.set(x + 1, fy + 2, z2 + 1, "wall_torch[facing=south]")
    # 屋根（三角屋根、棟は z 方向）
    ry = fy + height
    layer = 0
    while hx - layer >= 0:
        rx1, rx2 = x1 - 1 + layer, x2 + 1 - layer
        if rx2 - rx1 <= 1:
            w.fill(rx1, ry + layer, z1 - 1, rx2, ry + layer, z2 + 1, roof)
            break
        w.fill(rx1, ry + layer, z1 - 1, rx1, ry + layer, z2 + 1, roof)
        w.fill(rx2, ry + layer, z1 - 1, rx2, ry + layer, z2 + 1, roof)
        # 屋根の下の壁（三角の部分）
        if layer > 0:
            w.fill(rx1 + 1, ry + layer - 1, z1, rx2 - 1, ry + layer - 1, z1, wall)
            w.fill(rx1 + 1, ry + layer - 1, z2, rx2 - 1, ry + layer - 1, z2, wall)
        layer += 1
    # 家具
    bed(w, x1 + 1, fy, z1 + 2, "north", bed_color)
    w.set(x2 - 1, fy, z1 + 1, "crafting_table")
    w.set(x2 - 1, fy, z1 + 2, "chest[facing=west]")
    w.set(x, fy + height - 1, z, "lantern[hanging=true]")
    return {
        "name": "家", "center": (x, y, z), "bounds": (x1, y, z1, x2, ry + hx, z2),
        "entrance": (x, fy, z2 + 1), "inside": (x, fy, z),
        "treasure_spots": [(x1 + 1, fy, z2 - 1)],
    }


def tower(
    w: World, x: int, y: int, z: int,
    radius: int = 4, height: int = 20, material: str = "stone_bricks", roof: str = "dark_oak_planks",
    do_flatten: bool = True,
) -> Result:
    """丸い塔。中にはしごがあり、上まで登れる。"""
    radius = max(3, radius)
    height = max(8, height)
    fy = y + 1
    if do_flatten:
        flatten(w, x, y, z, radius=radius + 3, height=height + 10)
    w.cylinder(x, y, fy + height - 1, z, radius, material, hollow=True)
    w.disk(x, y, z, radius - 1, "stone_bricks")                # 床
    # 階ごとの床（中央に穴）
    for fl in range(fy + 5, fy + height - 1, 5):
        w.disk(x, fl, z, radius - 1, "oak_planks")
        w.fill(x - 1, fl, z - radius + 1, x + 1, fl, z - radius + 1, "air")  # はしご用の穴
    # はしご（北側の内壁）
    w.fill(x, fy, z - radius + 1, x, fy + height - 1, z - radius + 1, "ladder[facing=south]")
    # 窓
    for wy in range(fy + 3, fy + height - 2, 5):
        for dx, dz in ((radius, 0), (-radius, 0), (0, radius)):
            w.set(x + dx, wy, z + dz, "glass_pane")
    # 入口
    w.fill(x, fy, z + radius, x, fy + 1, z + radius, "air")
    door(w, x, fy, z + radius, "south", "spruce_door")
    # 屋上
    top = fy + height
    w.disk(x, top - 1, z, radius - 1, material)   # 屋上の床は最上層
    w.fill(x - 1, top - 1, z - radius + 1, x + 1, top - 1, z - radius + 1, "air")
    ring_battlements(w, x, top, z, radius, material)
    flag(w, x, top, z, 4, "blue_wool")
    for wy in range(fy + 1, top, 5):
        w.set(x + radius - 1, wy, z, "wall_torch[facing=west]")
    return {
        "name": "塔", "center": (x, y, z), "bounds": (x - radius, y, z - radius, x + radius, top + 5, z + radius),
        "entrance": (x, fy, z + radius + 1), "top": (x, top, z),
        "treasure_spots": [(x + 1, top, z + 1), (x - 1, fy, z + 1)],
    }


def castle(
    w: World, x: int, y: int, z: int,
    size: str = "medium", material: str = "stone_bricks", roof: str = "dark_oak_planks",
    flag_color: str = "red_wool", moat: bool = True, do_flatten: bool = True,
) -> Result:
    """お城。外壁・四隅の塔・門・堀・中央の天守（キープ）付き。"""
    half = {"small": 12, "medium": 18, "large": 26, "huge": 34}.get(size, 18)
    wall_h = 7 if half < 20 else 9
    tower_r = 3 if half < 20 else 4
    fy = y + 1
    if do_flatten:
        flatten(w, x, y, z, radius=half + tower_r + 6, height=wall_h + 40)
    x1, x2, z1, z2 = x - half, x + half, z - half, z + half

    # 堀
    if moat:
        m1, m2 = half + tower_r + 1, half + tower_r + 3
        w.fill(x - m2, y - 1, z - m2, x + m2, y, z + m2, "water")
        w.fill(x - m1 + 1, y - 1, z - m1 + 1, x + m1 - 1, y, z + m1 - 1, "grass_block")
        w.fill(x - m2 - 1, y - 2, z - m2 - 1, x + m2 + 1, y - 2, z + m2 + 1, "stone")  # 堀の底
        # 橋（南）
        w.fill(x - 2, y, z + m1 - 1, x + 2, y, z + m2 + 1, "oak_planks")
        w.fill(x - 3, y + 1, z + m1, x - 3, y + 1, z + m2 + 1, "oak_fence")
        w.fill(x + 3, y + 1, z + m1, x + 3, y + 1, z + m2 + 1, "oak_fence")

    # 中庭の床
    w.fill(x1, y, z1, x2, y, z2, "grass_block")
    w.fill(x - 2, y, z1, x + 2, y, z2, "stone_bricks")  # 参道
    w.fill(x1, y, z - 2, x2, y, z + 2, "stone_bricks")

    # 外壁（厚さ 2）
    w.walls(x1, fy, z1, x2, fy + wall_h - 1, z2, material)
    w.walls(x1 + 1, fy, z1 + 1, x2 - 1, fy + wall_h - 1, z2 - 1, material)
    battlements(w, x1, fy + wall_h, z1, x2, z2, material)
    # 壁の上の通路に松明
    for wx in range(x1 + 4, x2 - 3, 6):
        w.set(wx, fy + wall_h, z1 + 1, "torch")
        w.set(wx, fy + wall_h, z2 - 1, "torch")

    # 四隅の塔
    tower_top = fy + wall_h + 5
    corners = [(x1, z1), (x2, z1), (x1, z2), (x2, z2)]
    for cx, cz in corners:
        w.cylinder(cx, y, tower_top - 1, cz, tower_r, material, hollow=True)
        w.disk(cx, tower_top - 1, cz, tower_r - 1, material)
        w.disk(cx, fy + wall_h - 1, cz, tower_r - 1, "oak_planks")
        ring_battlements(w, cx, tower_top, cz, tower_r, material)
        w.fill(cx, fy, cz, cx, tower_top - 2, cz, "ladder[facing=south]")
        w.fill(cx, tower_top - 1, cz, cx, tower_top - 1, cz, "air")
        w.set(cx, tower_top, cz, "lantern")
    flag(w, x1, tower_top, z1, 5, flag_color)
    flag(w, x2, tower_top, z2, 5, flag_color)

    # 門（南）
    gate_h = 5
    w.fill(x - 2, fy, z2 - 1, x + 2, fy + gate_h - 1, z2, "air")
    w.fill(x - 2, fy + gate_h, z2 - 1, x + 2, fy + gate_h, z2, "polished_andesite")
    w.fill(x - 2, fy + gate_h - 1, z2, x + 2, fy + gate_h - 1, z2, "iron_bars")  # 落とし格子の雰囲気
    w.set(x - 3, fy + 3, z2 + 1, "wall_torch[facing=south]")
    w.set(x + 3, fy + 3, z2 + 1, "wall_torch[facing=south]")

    # 天守（キープ）
    kh = max(5, half // 2 - 1)
    keep_h = wall_h + 6
    kx1, kx2, kz1, kz2 = x - kh, x + kh, z - kh, z + kh
    w.hollow_box(kx1, fy, kz1, kx2, fy + keep_h - 1, kz2, material)
    w.fill(kx1, y, kz1, kx2, y, kz2, "polished_andesite")  # 1 階の床
    floors = list(range(fy + 5, fy + keep_h - 2, 5))
    for fl in floors:
        w.fill(kx1 + 1, fl, kz1 + 1, kx2 - 1, fl, kz2 - 1, "oak_planks")
        w.fill(kx1 + 1, fl, kz1 + 1, kx1 + 1, fl, kz1 + 1, "air")   # はしご穴
    w.fill(kx1 + 1, fy, kz1 + 1, kx1 + 1, fy + keep_h - 2, kz1 + 1, "ladder[facing=east]")
    for wy in range(fy + 2, fy + keep_h - 1, 5):     # 窓
        for wx in range(kx1 + 2, kx2 - 1, 3):
            w.set(wx, wy, kz1, "glass_pane")
            w.set(wx, wy, kz2, "glass_pane")
        for wz in range(kz1 + 2, kz2 - 1, 3):
            w.set(kx1, wy, wz, "glass_pane")
            w.set(kx2, wy, wz, "glass_pane")
    w.fill(x - 1, fy, kz2, x + 1, fy + 2, kz2, "air")
    door(w, x, fy, kz2, "south", "dark_oak_door")
    for fl in [fy] + floors:                        # 各階の明かり
        w.set(x, fl + 3, z, "lantern[hanging=true]")
    # 天守の屋上と小塔
    kt = fy + keep_h
    battlements(w, kx1, kt, kz1, kx2, kz2, material)
    w.fill(kx1 + 1, kt - 1, kz1 + 1, kx1 + 1, kt - 1, kz1 + 1, "air")
    small_r = max(2, kh // 2)
    w.cylinder(x, kt, kt + 5, z, small_r, material, hollow=True)
    w.disk(x, kt + 5, z, small_r, material)
    cone_roof(w, x, kt + 6, z, small_r, roof)
    flag(w, x, kt + 6 + small_r + 2, z, 4, flag_color)
    # 玉座の間（最上階）
    top_floor = floors[-1] if floors else fy
    w.set(x, top_floor + 1, z - kh + 2, "gold_block")
    w.set(x, top_floor + 2, z - kh + 2, "red_carpet")
    w.fill(x - 1, top_floor + 1, z - kh + 3, x + 1, top_floor + 1, z + kh - 2, "red_carpet")

    # 中庭の飾り
    for gx, gz in ((x1 + 5, z1 + 5), (x2 - 5, z1 + 5), (x1 + 5, z2 - 5), (x2 - 5, z2 - 5)):
        lamp_post(w, gx, y, gz)
        w.fill(gx - 1, y, gz - 1, gx + 1, y, gz + 1, "grass_block")
        w.set(gx - 1, fy, gz - 1, "poppy")
        w.set(gx + 1, fy, gz + 1, "dandelion")
    w.set(x + 6, fy, z + 6, "oak_sapling")

    return {
        "name": "お城", "size": size, "center": (x, y, z),
        "bounds": (x1 - tower_r, y, z1 - tower_r, x2 + tower_r, kt + 6 + small_r + 7, z2 + tower_r),
        "entrance": (x, fy, z2 + 2), "courtyard": (x, fy, z + kh + 3),
        "keep_door": (x, fy, kz2 + 1), "throne_room": (x, top_floor + 1, z), "keep_roof": (x, kt, z),
        "treasure_spots": [
            (x, top_floor + 1, z - kh + 3),         # 玉座のそば
            (kx1 + 2, fy, kz1 + 2),                 # 天守 1 階のすみ
            (x2 - 2, fy + wall_h - 1, z2 - 2),      # 南東の塔の中
            (x1 + 3, fy, z1 + 3),                   # 中庭のすみ
        ],
    }


def village(
    w: World, x: int, y: int, z: int,
    houses: int = 6, radius: int = 18, seed: int | None = None, do_flatten: bool = True,
) -> Result:
    """広場と井戸を中心に、家が輪になって並ぶ村。"""
    import math
    rng = random.Random(seed)
    houses = max(3, min(houses, 12))
    radius = max(14, radius)
    if do_flatten:
        flatten(w, x, y, z, radius=radius + 8, height=20)
    # 広場と井戸
    w.disk(x, y, z, 6, "stone_bricks")
    w.disk(x, y, z, 4, "dirt_path")
    w.walls(x - 1, y + 1, z - 1, x + 1, y + 1, z + 1, "cobblestone_wall")
    w.fill(x, y - 2, z, x, y, z, "water")
    for cx, cz in ((x - 1, z - 1), (x + 1, z - 1), (x - 1, z + 1), (x + 1, z + 1)):
        w.fill(cx, y + 2, cz, cx, y + 3, cz, "oak_fence")
    w.fill(x - 1, y + 4, z - 1, x + 1, y + 4, z + 1, "oak_slab")
    results: list[Result] = []
    for i in range(houses):
        a = 2 * math.pi * i / houses
        hx, hz = round(x + math.cos(a) * radius), round(z + math.sin(a) * radius)
        wd = rng.choice([5, 7, 7, 9])
        dp = rng.choice([5, 7, 7, 9])
        r = house(
            w, hx, y, hz, width=wd, depth=dp, height=rng.choice([3, 4, 4, 5]),
            wall=rng.choice(HOUSE_WALLS), roof=rng.choice(HOUSE_ROOFS), log=rng.choice(HOUSE_LOGS),
            bed_color=rng.choice(["red", "blue", "green", "yellow", "white", "pink"]), do_flatten=False,
        )
        results.append(r)
        # 道
        w.line(x, y, z, hx, y, hz, "dirt_path")
        w.line(x + 1, y, z, hx + 1, y, hz, "dirt_path")
        # 街灯
        lx, lz = round(x + math.cos(a) * 9), round(z + math.sin(a) * 9)
        lamp_post(w, lx, y, lz)
    # 畑
    fx, fz = x + 10, z + 10
    w.fill(fx - 3, y, fz - 3, fx + 3, y, fz + 3, "farmland[moisture=7]")
    w.fill(fx, y, fz - 3, fx, y, fz + 3, "water")
    w.fill(fx - 3, y + 1, fz - 3, fx + 3, y + 1, fz + 3, "wheat[age=7]")
    w.fill(fx, y + 1, fz - 3, fx, y + 1, fz + 3, "air")
    return {
        "name": "村", "center": (x, y, z), "houses": houses,
        "bounds": (x - radius - 6, y, z - radius - 6, x + radius + 6, y + 12, z + radius + 6),
        "entrance": (x, y + 1, z + 7), "well": (x, y, z),
        "treasure_spots": [r["treasure_spots"][0] for r in results] + [(fx + 2, y + 1, fz + 2)],
        "house_entrances": [r["entrance"] for r in results],
    }


def bridge(
    w: World, x: int, y: int, z: int,
    length: int = 20, direction: str = "south", width: int = 3, material: str = "oak_planks",
) -> Result:
    """(x, y, z) から direction の向きに伸びる橋。y は橋の床の高さ。"""
    dx, dz = {"north": (0, -1), "south": (0, 1), "east": (1, 0), "west": (-1, 0)}[direction]
    half = max(1, width // 2)
    ex, ez = x + dx * length, z + dz * length
    if dx == 0:
        w.fill(x - half, y, z, x + half, y, ez, material)
        w.fill(x - half - 1, y + 1, z, x - half - 1, y + 1, ez, "oak_fence")
        w.fill(x + half + 1, y + 1, z, x + half + 1, y + 1, ez, "oak_fence")
        w.fill(x - half - 1, y, z, x - half - 1, y, ez, material)
        w.fill(x + half + 1, y, z, x + half + 1, y, ez, material)
        for i in range(0, length + 1, 6):
            pz = z + dz * i
            w.fill(x - half - 1, y - 12, pz, x - half - 1, y - 1, pz, "stone_bricks")
            w.fill(x + half + 1, y - 12, pz, x + half + 1, y - 1, pz, "stone_bricks")
            w.set(x - half - 1, y + 2, pz, "lantern")
            w.set(x + half + 1, y + 2, pz, "lantern")
    else:
        w.fill(x, y, z - half, ex, y, z + half, material)
        w.fill(x, y + 1, z - half - 1, ex, y + 1, z - half - 1, "oak_fence")
        w.fill(x, y + 1, z + half + 1, ex, y + 1, z + half + 1, "oak_fence")
        w.fill(x, y, z - half - 1, ex, y, z - half - 1, material)
        w.fill(x, y, z + half + 1, ex, y, z + half + 1, material)
        for i in range(0, length + 1, 6):
            px = x + dx * i
            w.fill(px, y - 12, z - half - 1, px, y - 1, z - half - 1, "stone_bricks")
            w.fill(px, y - 12, z + half + 1, px, y - 1, z + half + 1, "stone_bricks")
            w.set(px, y + 2, z - half - 1, "lantern")
            w.set(px, y + 2, z + half + 1, "lantern")
    return {"name": "橋", "start": (x, y, z), "end": (ex, y, ez), "treasure_spots": [(ex, y + 1, ez)]}


def maze(
    w: World, x: int, y: int, z: int,
    cells: int = 8, wall: str = "oak_leaves[persistent=true]", height: int = 3, seed: int | None = None,
    do_flatten: bool = True,
) -> Result:
    """生け垣の迷路。入口は南側の中央、ゴールは一番遠いマス。"""
    rng = random.Random(seed)
    cells = max(3, min(cells, 15))
    n = cells * 2 + 1
    half = n // 2
    x0, z0 = x - half, z - half  # 迷路の左上（最小座標）
    if do_flatten:
        flatten(w, x, y, z, radius=half + 3, height=height + 5)
    grid = [[1] * n for _ in range(n)]  # 1 = 壁

    def carve(cx: int, cz: int) -> None:
        grid[cz][cx] = 0
        dirs = [(2, 0), (-2, 0), (0, 2), (0, -2)]
        rng.shuffle(dirs)
        for ddx, ddz in dirs:
            nx, nz = cx + ddx, cz + ddz
            if 1 <= nx < n - 1 and 1 <= nz < n - 1 and grid[nz][nx] == 1:
                grid[cz + ddz // 2][cx + ddx // 2] = 0
                carve(nx, nz)

    import sys
    old = sys.getrecursionlimit()
    sys.setrecursionlimit(max(old, 10000))
    try:
        carve(1, 1)
    finally:
        sys.setrecursionlimit(old)
    # 入口（南の中央）とゴール（幅優先で一番遠いマス）
    entrance_x = 1 if grid[n - 2][1] == 0 else 1
    grid[n - 1][entrance_x] = 0
    from collections import deque
    dist = {(entrance_x, n - 2): 0}
    dq = deque([(entrance_x, n - 2)])
    while dq:
        cx, cz = dq.popleft()
        for ddx, ddz in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, nz = cx + ddx, cz + ddz
            if 0 <= nx < n and 0 <= nz < n and grid[nz][nx] == 0 and (nx, nz) not in dist:
                dist[(nx, nz)] = dist[(cx, cz)] + 1
                dq.append((nx, nz))
    goal = max(dist, key=dist.get)
    # 床と壁（行ごとに連続した壁をまとめて fill）
    w.fill(x0, y, z0, x0 + n - 1, y, z0 + n - 1, "grass_block")
    for gz in range(n):
        gx = 0
        while gx < n:
            if grid[gz][gx] == 1:
                start = gx
                while gx < n and grid[gz][gx] == 1:
                    gx += 1
                w.fill(x0 + start, y + 1, z0 + gz, x0 + gx - 1, y + height, z0 + gz, wall)
            else:
                w.set(x0 + gx, y, z0 + gz, "dirt_path")
                gx += 1
    gxw, gzw = x0 + goal[0], z0 + goal[1]
    w.set(gxw, y, gzw, "gold_block")
    w.set(x0 + entrance_x, y + height + 1, z0 + n - 1, "lantern")
    return {
        "name": "迷路", "center": (x, y, z), "bounds": (x0, y, z0, x0 + n - 1, y + height, z0 + n - 1),
        "entrance": (x0 + entrance_x, y + 1, z0 + n), "goal": (gxw, y + 1, gzw),
        "treasure_spots": [(gxw, y + 1, gzw)],
    }


def pyramid(
    w: World, x: int, y: int, z: int,
    half: int = 12, material: str = "sandstone", do_flatten: bool = True,
) -> Result:
    """ピラミッド。中に秘密の部屋があり、南側から入れる。"""
    half = max(6, half)
    if do_flatten:
        flatten(w, x, y, z, radius=half + 3, height=half + 5, surface="sand")
    w.pyramid(x, y + 1, z, half, material)
    # 秘密の部屋
    r = max(2, half // 3)
    w.clear(x - r, y + 1, z - r, x + r, y + r + 1, z + r)
    w.fill(x - r, y, z - r, x + r, y, z + r, "polished_andesite")  # 部屋の床
    # 入口の通路（南）
    w.clear(x - 1, y + 1, z + r, x + 1, y + 2, z + half + 1)
    w.set(x - 2, y + 3, z + half + 1, "wall_torch[facing=south]")
    w.set(x + 2, y + 3, z + half + 1, "wall_torch[facing=south]")
    for tz in range(z + r, z + half, 4):
        w.set(x - 1, y + 2, tz, "wall_torch[facing=east]")
    for cx, cz in ((x - r + 1, z - r + 1), (x + r - 1, z - r + 1), (x - r + 1, z + r - 1), (x + r - 1, z + r - 1)):
        w.set(cx, y + 1, cz, "torch")
    w.set(x, y + 1, z, "gold_block")
    w.set(x, y + half + 1, z, "glowstone")  # 頂上を光らせる
    return {
        "name": "ピラミッド", "center": (x, y, z), "bounds": (x - half, y, z - half, x + half, y + half + 1, z + half),
        "entrance": (x, y + 1, z + half + 1), "secret_room": (x, y + 1, z),
        "treasure_spots": [(x, y + 2, z), (x - r + 1, y + 1, z)],
    }


def rainbow(w: World, x: int, y: int, z: int, radius: int = 12, axis: str = "x") -> Result:
    """7 色の虹。"""
    radius = max(8, radius)
    for i, color in enumerate(WOOL_COLORS):
        w.arch(x, y + 1, z, radius - i, color, axis=axis)
    return {"name": "虹", "center": (x, y, z), "top": (x, y + radius + 1, z), "treasure_spots": [(x, y + 1, z)]}


def fountain(w: World, x: int, y: int, z: int, radius: int = 4, material: str = "stone_bricks") -> Result:
    """噴水。"""
    radius = max(3, radius)
    w.disk(x, y, z, radius + 1, material)
    w.disk(x, y + 1, z, radius, material, hollow=True)
    w.disk(x, y + 1, z, radius - 1, "water")
    w.fill(x, y + 1, z, x, y + 3, z, material)
    w.set(x, y + 4, z, "water")
    w.set(x, y + 5, z, "sea_lantern")
    return {"name": "噴水", "center": (x, y, z), "treasure_spots": [(x + radius + 2, y + 1, z)]}


def big_tree(w: World, x: int, y: int, z: int, height: int = 14, log: str = "oak_log", leaves: str = "oak_leaves[persistent=true]") -> Result:
    """大きな木。幹の中が空洞で、上に秘密の小部屋がある。"""
    height = max(10, height)
    w.cylinder(x, y + 1, y + height, z, 1.6, log, hollow=False)
    w.fill(x, y + 1, z, x, y + height - 2, z, "ladder[facing=south]")
    w.fill(x, y + 1, z + 2, x, y + 2, z + 2, "air")
    w.sphere(x, y + height + 2, z, 6, leaves, hollow=False)
    w.sphere(x, y + height + 2, z, 2.5, "air")
    w.fill(x, y + height - 1, z, x, y + height + 1, z, "air")
    w.set(x, y + height + 5, z, "glowstone")
    return {"name": "大きな木", "center": (x, y, z), "secret_room": (x, y + height, z), "treasure_spots": [(x + 1, y + height, z + 1)]}


# --------------------------------------------------------------------------
# 登録表（AI がツールから呼ぶ）
# --------------------------------------------------------------------------
STRUCTURES: dict[str, tuple[Callable[..., Result], str]] = {
    "castle": (castle, "お城。params: size(small/medium/large/huge), material, roof, flag_color, moat(true/false)"),
    "house": (house, "家。params: width, depth, height, wall, roof, log, bed_color"),
    "village": (village, "村。params: houses(3-12), radius, seed"),
    "tower": (tower, "塔。params: radius(3-8), height(8-60), material, roof"),
    "bridge": (bridge, "橋。params: length, direction(north/south/east/west), width, material。yは橋の床の高さ"),
    "maze": (maze, "迷路。params: cells(3-15), wall, height, seed。ゴール座標が返る"),
    "pyramid": (pyramid, "ピラミッド。params: half(6-30), material"),
    "rainbow": (rainbow, "虹。params: radius, axis(x/z)"),
    "fountain": (fountain, "噴水。params: radius, material"),
    "big_tree": (big_tree, "大きな木。params: height, log, leaves"),
    "flatten": (flatten, "土地をならす。params: radius, height, surface"),
}


def build(w: World, kind: str, x: int, y: int, z: int, params: dict[str, Any] | None = None) -> Result:
    if kind not in STRUCTURES:
        raise ValueError(f"知らない建物です: {kind}。使えるのは {', '.join(STRUCTURES)}")
    func, _ = STRUCTURES[kind]
    return func(w, int(x), int(y), int(z), **(params or {}))


def catalog_text() -> str:
    return "\n".join(f"- {k}: {desc}" for k, (_, desc) in STRUCTURES.items())
