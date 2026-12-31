"""ゲームの状態管理：プレイヤーの位置、宝探し、お祝い演出、安全なコマンド実行。"""
from __future__ import annotations

import json
import math
import re
from pathlib import Path
from dataclasses import dataclass, field
from typing import Any

from .world import World, norm_block

# 子どもが遊ぶ環境で AI に使わせないコマンド
FORBIDDEN_COMMANDS = {
    "stop", "op", "deop", "ban", "ban-ip", "pardon", "kick", "whitelist", "save-off", "reload",
    "debug", "perf", "publish", "setidletimeout", "datapack", "function", "jfr", "transfer",
}
_FLOAT = re.compile(r"(-?\d+(?:\.\d+)?)[dfb]?")


@dataclass
class Treasure:
    id: int
    name: str
    x: int
    y: int
    z: int
    hint: str
    items: list[dict[str, Any]]
    found: bool = False


@dataclass
class GameState:
    player: str
    legacy_nbt: bool = False
    treasures: list[Treasure] = field(default_factory=list)
    structures: list[dict[str, Any]] = field(default_factory=list)
    _next_id: int = 1

    # ---- プレイヤー -----------------------------------------------------
    def player_position(self, rcon) -> dict[str, Any]:
        out = rcon.command(f"data get entity {self.player} Pos")
        nums = _FLOAT.findall(out)
        if len(nums) < 3:
            raise RuntimeError(f"プレイヤー {self.player} が見つかりません（サーバーにログインしていますか？）: {out[:80]}")
        px, py, pz = (float(n) for n in nums[-3:])
        rot = rcon.command(f"data get entity {self.player} Rotation")
        rnums = _FLOAT.findall(rot)
        yaw = float(rnums[-2]) if len(rnums) >= 2 else 0.0
        dim_out = rcon.command(f"data get entity {self.player} Dimension")
        dim = "overworld"
        for d in ("overworld", "the_nether", "the_end"):
            if d in dim_out:
                dim = d
        # yaw: 0 = 南(+z), 90 = 西(-x), 180/-180 = 北(-z), -90 = 東(+x)
        rad = math.radians(yaw)
        fx, fz = -math.sin(rad), math.cos(rad)
        facing = ["south", "west", "north", "east"][int(((yaw + 45) % 360) // 90)]
        return {
            "x": math.floor(px), "y": math.floor(py), "z": math.floor(pz),
            "ground_y": math.floor(py) - 1,
            "facing": facing, "facing_vector": (round(fx, 2), round(fz, 2)),
            "dimension": dim,
        }

    @staticmethod
    def spot_in_front(pos: dict[str, Any], distance: int) -> tuple[int, int, int]:
        """プレイヤーの正面 distance ブロック先の地面座標。"""
        fx, fz = pos["facing_vector"]
        return (round(pos["x"] + fx * distance), pos["ground_y"], round(pos["z"] + fz * distance))

    # ---- コマンド --------------------------------------------------------
    def safe_command(self, rcon, cmd: str) -> str:
        cmd = cmd.strip().lstrip("/")
        head = cmd.split(" ", 1)[0].lower()
        if head in FORBIDDEN_COMMANDS:
            return f"このコマンドは使えません: {head}"
        if head == "kill" and ("@a" in cmd or self.player in cmd or cmd.strip() == "kill"):
            return "プレイヤーを倒すコマンドは使えません"
        if head == "gamerule" and "keepinventory" in cmd.lower() and "false" in cmd.lower():
            return "keepInventory は true のままにします"
        return rcon.command(cmd)

    # ---- 宝探し ----------------------------------------------------------
    def _item_nbt(self, slot: int, item: dict[str, Any]) -> str:
        item_id = norm_block(str(item.get("id", "diamond")))
        count = int(item.get("count", 1))
        if self.legacy_nbt:
            return f'{{Slot:{slot}b,id:"{item_id}",Count:{count}b}}'
        return f'{{Slot:{slot}b,id:"{item_id}",count:{count}}}'

    def place_treasure(self, rcon, x: int, y: int, z: int, name: str, hint: str,
                       items: list[dict[str, Any]], hidden: bool = False) -> Treasure:
        slots = ",".join(self._item_nbt(i, it) for i, it in enumerate(items[:27]))
        rcon.command(f"setblock {x} {y} {z} minecraft:chest{{Items:[{slots}]}} replace")
        if hidden:
            rcon.command(f"setblock {x} {y + 1} {z} minecraft:grass_block")
        t = Treasure(self._next_id, name, x, y, z, hint, items)
        self._next_id += 1
        self.treasures.append(t)
        return t

    def check_treasures(self, rcon) -> list[dict[str, Any]]:
        """宝箱が開けられた（中身が空になった）かを調べる。"""
        try:
            pos = self.player_position(rcon)
        except RuntimeError:
            pos = None
        report = []
        for t in self.treasures:
            status: dict[str, Any] = {"id": t.id, "name": t.name, "hint": t.hint, "found": t.found}
            if not t.found:
                out = rcon.command(f"data get block {t.x} {t.y} {t.z} Items")
                # 例: "Block at 20, 64, -21 has the following block data: [{Slot:0b,...}]"
                #     空なら "[]"、箱が壊されていれば "... is not a block entity"
                has_items = "following" in out.lower() and "[]" not in out.replace(" ", "")
                if not has_items:
                    # 中身が空、または箱がなくなった → 見つけたことにする
                    t.found = True
                    status["found"] = True
                    status["just_found"] = True
            if pos is not None:
                d = math.dist((pos["x"], pos["y"], pos["z"]), (t.x, t.y, t.z))
                status["distance"] = round(d)
                status["direction"] = _direction_word(pos, t)
            report.append(status)
        return report

    # ---- 演出 --------------------------------------------------------------
    def celebrate(self, rcon, message: str, x: int | None = None, y: int | None = None, z: int | None = None) -> None:
        title = json.dumps({"text": message, "color": "gold", "bold": True}, ensure_ascii=False)
        rcon.command(f"title {self.player} times 10 60 20")
        rcon.command(f"title {self.player} title {title}")
        rcon.command(f"playsound minecraft:ui.toast.challenge_complete master {self.player}")
        rcon.command(f"playsound minecraft:entity.player.levelup master {self.player}")
        if x is None or y is None or z is None:
            try:
                p = self.player_position(rcon)
                x, y, z = p["x"], p["y"], p["z"]
            except RuntimeError:
                return
        colors = ["16711680", "65280", "255", "16776960", "16711935", "65535"]
        shapes = ["small_ball", "large_ball", "star"]
        for i in range(5):
            fx, fz = x + (i - 2) * 2, z + (2 if i % 2 else -2)
            color = colors[i % len(colors)]
            if self.legacy_nbt:
                nbt = (f'{{LifeTime:{25 + i * 5},FireworksItem:{{id:"minecraft:firework_rocket",Count:1b,'
                       f'tag:{{Fireworks:{{Explosions:[{{Type:{i % 3}b,Flicker:1b,Colors:[I;{color}]}}]}}}}}}}}')
            else:
                nbt = (f'{{LifeTime:{25 + i * 5},FireworksItem:{{id:"minecraft:firework_rocket",count:1,'
                       f'components:{{"minecraft:fireworks":{{explosions:[{{shape:"{shapes[i % 3]}",'
                       f'has_twinkle:true,colors:[I;{color}]}}]}}}}}}}}')
            rcon.command(f"summon minecraft:firework_rocket {fx} {y + 1} {fz} {nbt}")

    def subtitle(self, rcon, speaker: str, text: str) -> None:
        payload = json.dumps([{"text": f"<{speaker}> ", "color": "aqua"}, {"text": text, "color": "white"}],
                             ensure_ascii=False)
        rcon.command(f"tellraw {self.player} {payload}")

    # ---- 保存と読み込み（翌日も宝箱や建物を覚えておく） --------------------
    def save(self, path: Path) -> None:
        data = {
            "player": self.player,
            "next_id": self._next_id,
            "treasures": [t.__dict__ for t in self.treasures],
            "structures": self.structures,
        }
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=1, default=str), encoding="utf-8")

    @classmethod
    def load(cls, path: Path, player: str, legacy_nbt: bool = False) -> "GameState":
        g = cls(player, legacy_nbt=legacy_nbt)
        if not path.exists():
            return g
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return g
        g.treasures = [Treasure(**t) for t in data.get("treasures", [])]
        g.structures = data.get("structures", [])
        g._next_id = int(data.get("next_id", len(g.treasures) + 1))
        return g

    # ---- 状態の要約（AI に渡す） ----------------------------------------
    def summary(self) -> str:
        lines = []
        if self.structures:
            lines.append("建てたもの: " + "; ".join(
                f"{s['name']}(中心 {s['center'][0]},{s['center'][1]},{s['center'][2]})" for s in self.structures[-8:]))
        if self.treasures:
            lines.append("宝箱: " + "; ".join(
                f"#{t.id} {t.name} ({t.x},{t.y},{t.z}) {'見つけた' if t.found else 'まだ'}" for t in self.treasures[-8:]))
        return "\n".join(lines) if lines else "まだ何も建てていない"


def _direction_word(pos: dict[str, Any], t: Treasure) -> str:
    dx, dz, dy = t.x - pos["x"], t.z - pos["z"], t.y - pos["y"]
    parts = []
    if abs(dz) > 3:
        parts.append("北" if dz < 0 else "南")
    if abs(dx) > 3:
        parts.append("西" if dx < 0 else "東")
    if dy > 4:
        parts.append("上の方")
    elif dy < -4:
        parts.append("地下")
    return "".join(parts) or "すぐ近く"


def run_build_code(code: str, world: World, lib, origin: tuple[int, int, int]) -> dict[str, Any]:
    """AI が書いた建築コードを限定された名前空間で実行する。"""
    import math as _math
    import random as _random

    allowed_builtins = {
        "range": range, "len": len, "min": min, "max": max, "abs": abs, "round": round, "int": int,
        "float": float, "str": str, "list": list, "dict": dict, "tuple": tuple, "enumerate": enumerate,
        "zip": zip, "sorted": sorted, "reversed": reversed, "sum": sum, "any": any, "all": all,
        "bool": bool, "print": lambda *a, **k: None, "True": True, "False": False, "None": None,
    }
    ns: dict[str, Any] = {
        "__builtins__": allowed_builtins,
        "w": world, "lib": lib, "math": _math, "random": _random,
        "ox": origin[0], "oy": origin[1], "oz": origin[2],
        "result": {},
    }
    banned = ("import", "open(", "exec(", "eval(", "__", "os.", "sys.", "subprocess")
    for b in banned:
        if b in code:
            raise ValueError(f"このコードには使えない言葉が入っています: {b}")
    exec(compile(code, "<build>", "exec"), ns)  # noqa: S102 - 制限付き名前空間で実行
    res = ns.get("result")
    return res if isinstance(res, dict) else {}
