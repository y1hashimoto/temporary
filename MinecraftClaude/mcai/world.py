"""ブロック操作をまとめて Minecraft サーバーへ送るための World API。

AI（Claude）が書く建築コードや structures.py の生成関数は、この World
オブジェクトの fill / set / cylinder / sphere ... を呼ぶだけでよく、
実際のコマンド送信は flush() でまとめて行う。

Minecraft の /fill は 1 コマンドあたり 32768 ブロックまでなので、
大きな直方体は自動で分割する。
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Iterable

FILL_LIMIT = 32768
MIN_Y, MAX_Y = -64, 319


def norm_block(block: str) -> str:
    """'stone' -> 'minecraft:stone'。ブロックステートや NBT 付きもそのまま通す。"""
    block = block.strip()
    if not block:
        raise ValueError("ブロック名が空です")
    if ":" in block.split("[")[0].split("{")[0]:
        return block
    return "minecraft:" + block


@dataclass
class Box:
    x1: int
    y1: int
    z1: int
    x2: int
    y2: int
    z2: int

    def normalized(self) -> "Box":
        return Box(
            min(self.x1, self.x2), min(self.y1, self.y2), min(self.z1, self.z2),
            max(self.x1, self.x2), max(self.y1, self.y2), max(self.z1, self.z2),
        )

    @property
    def volume(self) -> int:
        b = self.normalized()
        return (b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1) * (b.z2 - b.z1 + 1)


def split_box(box: Box, limit: int = FILL_LIMIT) -> Iterable[Box]:
    """体積が limit を超える直方体を、limit 以下の直方体に分割する。"""
    b = box.normalized()
    if b.volume <= limit:
        yield b
        return
    # 一番長い軸で半分に割る
    dx, dy, dz = b.x2 - b.x1, b.y2 - b.y1, b.z2 - b.z1
    if dx >= dy and dx >= dz and dx > 0:
        mid = (b.x1 + b.x2) // 2
        yield from split_box(Box(b.x1, b.y1, b.z1, mid, b.y2, b.z2), limit)
        yield from split_box(Box(mid + 1, b.y1, b.z1, b.x2, b.y2, b.z2), limit)
    elif dz >= dy and dz > 0:
        mid = (b.z1 + b.z2) // 2
        yield from split_box(Box(b.x1, b.y1, b.z1, b.x2, b.y2, mid), limit)
        yield from split_box(Box(b.x1, b.y1, mid + 1, b.x2, b.y2, b.z2), limit)
    else:
        mid = (b.y1 + b.y2) // 2
        yield from split_box(Box(b.x1, b.y1, b.z1, b.x2, mid, b.z2), limit)
        yield from split_box(Box(b.x1, mid + 1, b.z1, b.x2, b.y2, b.z2), limit)


@dataclass
class World:
    """ブロック操作を貯めておき、flush() でサーバーに送るバッファ。"""

    commands: list[str] = field(default_factory=list)
    blocks_touched: int = 0
    max_commands: int = 20000

    # ---- 基本操作 -------------------------------------------------------
    def _add(self, cmd: str) -> None:
        if len(self.commands) >= self.max_commands:
            raise RuntimeError("建築が大きすぎます（コマンド数の上限）。サイズを小さくしてください。")
        self.commands.append(cmd)

    def command(self, cmd: str) -> None:
        """任意のサーバーコマンドを追加する（/ は不要）。"""
        self._add(cmd.lstrip("/"))

    def set(self, x: int, y: int, z: int, block: str) -> None:
        """1 ブロック置く。"""
        x, y, z = int(x), int(y), int(z)
        if not (MIN_Y <= y <= MAX_Y):
            return
        self.blocks_touched += 1
        self._add(f"setblock {x} {y} {z} {norm_block(block)}")

    def fill(self, x1: int, y1: int, z1: int, x2: int, y2: int, z2: int, block: str, mode: str = "") -> None:
        """直方体を埋める。mode は '' / 'hollow' / 'outline' / 'replace' / 'keep' / 'destroy'。"""
        box = Box(int(x1), int(y1), int(z1), int(x2), int(y2), int(z2)).normalized()
        box.y1, box.y2 = max(box.y1, MIN_Y), min(box.y2, MAX_Y)
        if box.y1 > box.y2:
            return
        block_s = norm_block(block)
        suffix = f" {mode}" if mode else ""
        for b in split_box(box):
            self.blocks_touched += b.volume
            self._add(f"fill {b.x1} {b.y1} {b.z1} {b.x2} {b.y2} {b.z2} {block_s}{suffix}")

    def clear(self, x1: int, y1: int, z1: int, x2: int, y2: int, z2: int) -> None:
        """空気にする。"""
        self.fill(x1, y1, z1, x2, y2, z2, "air")

    def hollow_box(self, x1: int, y1: int, z1: int, x2: int, y2: int, z2: int, block: str) -> None:
        """外側 1 ブロックだけの箱（中は空気になる）。"""
        self.fill(x1, y1, z1, x2, y2, z2, block, "hollow")

    def walls(self, x1: int, y1: int, z1: int, x2: int, y2: int, z2: int, block: str) -> None:
        """四方の壁だけ（床・天井なし、中はそのまま）。"""
        b = Box(x1, y1, z1, x2, y2, z2).normalized()
        self.fill(b.x1, b.y1, b.z1, b.x2, b.y2, b.z1, block)
        self.fill(b.x1, b.y1, b.z2, b.x2, b.y2, b.z2, block)
        self.fill(b.x1, b.y1, b.z1, b.x1, b.y2, b.z2, block)
        self.fill(b.x2, b.y1, b.z1, b.x2, b.y2, b.z2, block)

    # ---- 図形 -----------------------------------------------------------
    def disk(self, cx: int, y: int, cz: int, r: float, block: str, hollow: bool = False, thickness: float = 1.0) -> None:
        """水平な円板（または円環）。行ごとに fill するのでコマンド数が少ない。"""
        r_out = r + 0.5
        r_in = (r - thickness) + 0.5 if hollow else -1.0
        ri = int(math.ceil(r))
        for dz in range(-ri, ri + 1):
            runs: list[tuple[int, int]] = []
            start: int | None = None
            for dx in range(-ri, ri + 2):
                d2 = dx * dx + dz * dz
                inside = dx <= ri and d2 <= r_out * r_out and d2 > r_in * r_in
                if inside and start is None:
                    start = dx
                elif not inside and start is not None:
                    runs.append((start, dx - 1))
                    start = None
            for a, b in runs:
                self.fill(cx + a, y, cz + dz, cx + b, y, cz + dz, block)

    def cylinder(self, cx: int, y1: int, y2: int, cz: int, r: float, block: str, hollow: bool = False) -> None:
        """縦向きの円柱。hollow=True で筒（壁の厚さ 1）。"""
        y1, y2 = min(y1, y2), max(y1, y2)
        # 同じ形の層が続くので、1 層分のコマンドを y 方向に伸ばして作る
        tmp = World(max_commands=self.max_commands)
        tmp.disk(cx, y1, cz, r, block, hollow=hollow)
        for cmd in tmp.commands:
            parts = cmd.split(" ")
            # fill x1 y1 z1 x2 y2 z2 block
            parts[2] = str(y1)
            parts[5] = str(y2)
            self.blocks_touched += (int(parts[4]) - int(parts[1]) + 1) * (y2 - y1 + 1)
            self._add(" ".join(parts))

    def sphere(self, cx: int, cy: int, cz: int, r: float, block: str, hollow: bool = False) -> None:
        """球（hollow=True で殻だけ）。"""
        ri = int(math.ceil(r))
        for dy in range(-ri, ri + 1):
            yy = cy + dy
            if not (MIN_Y <= yy <= MAX_Y):
                continue
            rem = (r + 0.5) ** 2 - dy * dy
            if rem <= 0:
                continue
            layer_r = math.sqrt(rem) - 0.5
            if hollow:
                rem_in = (r - 0.5) ** 2 - dy * dy
                if rem_in <= 0:
                    self.disk(cx, yy, cz, layer_r, block)
                else:
                    inner_r = math.sqrt(rem_in) - 0.5
                    self.disk(cx, yy, cz, layer_r, block, hollow=True, thickness=max(1.0, layer_r - inner_r))
            else:
                self.disk(cx, yy, cz, layer_r, block)

    def dome(self, cx: int, cy: int, cz: int, r: float, block: str, hollow: bool = True) -> None:
        """半球（上半分）。"""
        tmp = World(max_commands=self.max_commands)
        tmp.sphere(cx, cy, cz, r, block, hollow=hollow)
        for cmd in tmp.commands:
            parts = cmd.split(" ")
            if int(parts[2]) >= cy:
                self._add(cmd)
        self.blocks_touched += tmp.blocks_touched // 2

    def pyramid(self, cx: int, y: int, cz: int, half: int, block: str, hollow: bool = False, step: int = 1) -> None:
        """四角錐。half は底面の中心から端までの距離。"""
        level = 0
        h = half
        while h >= 0:
            yy = y + level
            if hollow and h > 1:
                self.walls(cx - h, yy, cz - h, cx + h, yy, cz + h, block)
            else:
                self.fill(cx - h, yy, cz - h, cx + h, yy, cz + h, block)
            h -= step
            level += 1

    def line(self, x1: int, y1: int, z1: int, x2: int, y2: int, z2: int, block: str) -> None:
        """2 点を結ぶブロックの線。"""
        n = max(abs(x2 - x1), abs(y2 - y1), abs(z2 - z1), 1)
        for i in range(n + 1):
            t = i / n
            self.set(round(x1 + (x2 - x1) * t), round(y1 + (y2 - y1) * t), round(z1 + (z2 - z1) * t), block)

    def arch(self, cx: int, y: int, cz: int, r: int, block: str, axis: str = "x", thickness: int = 1) -> None:
        """半円のアーチ（虹や門に使う）。axis は 'x' か 'z'（アーチが伸びる方向）。"""
        for t in range(thickness):
            rr = r - t
            steps = max(8, rr * 6)
            for i in range(steps + 1):
                a = math.pi * i / steps
                dx = round(math.cos(a) * rr)
                dy = round(math.sin(a) * rr)
                if axis == "x":
                    self.set(cx + dx, y + dy, cz, block)
                else:
                    self.set(cx, y + dy, cz + dx, block)

    # ---- 送信 -----------------------------------------------------------
    def flush(self, rcon, progress: Callable[[int, int], None] | None = None) -> int:
        """貯めたコマンドをサーバーへ送る。送ったコマンド数を返す。"""
        total = len(self.commands)
        for i, cmd in enumerate(self.commands):
            rcon.command(cmd)
            if progress and (i % 50 == 0 or i == total - 1):
                progress(i + 1, total)
        self.commands = []
        return total
