"""Claude を使った AI の頭脳。会話の管理、ツール（Minecraft 操作）の実行を行う。"""
from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Any, Callable

import anthropic

from . import structures
from .config import Config
from .costs import CostTracker
from .game import GameState, run_build_code
from .world import World

log = logging.getLogger("mcai.brain")

BETA_FALLBACK = "server-side-fallback-2026-07-01"
BETA_COMPACT = "compact-2026-01-12"


# --------------------------------------------------------------------------
# ツール定義（Claude に渡すスキーマ）
# --------------------------------------------------------------------------
def _schema(props: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required, "additionalProperties": False}


TOOLS: list[dict[str, Any]] = [
    {
        "name": "get_player_info",
        "description": "プレイヤーの今の座標・向き・足元の地面の高さ(ground_y)と、正面8ブロック先の建築に向いた地点(build_spot)を返す。何かを建てる前・場所を聞かれた時に必ず呼ぶ。",
        "input_schema": _schema({}, []),
        "strict": True,
    },
    {
        "name": "build_structure",
        "description": (
            "用意された設計図から建物を建てる。(x, y, z) は建物の中心で、y は地面のブロックの高さ(ground_y)。"
            "通常は get_player_info の build_spot を使う。大きい物はプレイヤーから十分離す(castle は 30 以上)。"
            "返り値に入口や宝箱を隠すのに向いた座標 treasure_spots が入る。\n使える kind:\n" + structures.catalog_text()
        ),
        "input_schema": _schema({
            "kind": {"type": "string", "enum": list(structures.STRUCTURES)},
            "x": {"type": "integer"}, "y": {"type": "integer"}, "z": {"type": "integer"},
            "params": {"type": "object", "description": "kind ごとのパラメータ(JSON)。省略可。",
                       "additionalProperties": True},
        }, ["kind", "x", "y", "z", "params"]),
        "strict": True,
    },
    {
        "name": "build_with_code",
        "description": (
            "設計図にない物を Python コードで自由に建てる。変数 w (World) と lib (設計図ライブラリ) と math, random が使える。"
            "ox, oy, oz に建築の中心座標(地面の高さ)を渡すこと。コードの中で結果を result 辞書に入れると返ってくる。\n"
            "World API: w.set(x,y,z,block) / w.fill(x1,y1,z1,x2,y2,z2,block,mode='') / w.clear(...) / "
            "w.hollow_box(...) / w.walls(...) / w.disk(cx,y,cz,r,block,hollow=False) / w.cylinder(cx,y1,y2,cz,r,block,hollow=False) / "
            "w.sphere(cx,cy,cz,r,block,hollow=False) / w.dome(cx,cy,cz,r,block) / w.pyramid(cx,y,cz,half,block) / "
            "w.line(x1,y1,z1,x2,y2,z2,block) / w.arch(cx,y,cz,r,block,axis='x') / w.command('任意のコマンド')。"
            "lib.house(w,x,y,z,...) など structures の関数も呼べる(lib.flatten, lib.castle, lib.tower, lib.lamp_post, lib.door, lib.bed, lib.flag ...)。"
            "ブロック名は 'stone_bricks' のように minecraft: なしで書ける。block state も 'oak_stairs[facing=north]' のように書ける。"
            "import は禁止。巨大すぎる建築(100万ブロック超)は避ける。"
        ),
        "input_schema": _schema({
            "description": {"type": "string", "description": "何を建てるかの短い説明"},
            "ox": {"type": "integer"}, "oy": {"type": "integer"}, "oz": {"type": "integer"},
            "code": {"type": "string"},
        }, ["description", "ox", "oy", "oz", "code"]),
        "strict": True,
    },
    {
        "name": "minecraft_command",
        "description": (
            "Minecraft のサーバーコマンドを 1 つ実行する(先頭の / は不要)。例: 'time set day', 'weather clear', "
            "'gamemode creative <player>', 'give <player> diamond 5', 'tp <player> x y z', 'summon horse x y z', "
            "'effect give <player> speed 60 1', 'setblock x y z torch', 'fill ...'。危険なコマンド(stop, op, kill 等)は拒否される。"
        ),
        "input_schema": _schema({"command": {"type": "string"}}, ["command"]),
        "strict": True,
    },
    {
        "name": "place_treasure",
        "description": (
            "宝箱(チェスト)を置いて宝探しに登録する。items は [{id:'diamond', count:3}, ...]。"
            "hidden=true にすると箱の上に草ブロックを置いて隠す(地面に埋める時)。hint は後でヒントを出すためのメモ。"
        ),
        "input_schema": _schema({
            "name": {"type": "string", "description": "宝の名前(例: 海賊の宝)"},
            "x": {"type": "integer"}, "y": {"type": "integer"}, "z": {"type": "integer"},
            "hint": {"type": "string"},
            "items": {"type": "array", "items": _schema({"id": {"type": "string"}, "count": {"type": "integer"}}, ["id", "count"])},
            "hidden": {"type": "boolean"},
        }, ["name", "x", "y", "z", "hint", "items", "hidden"]),
        "strict": True,
    },
    {
        "name": "check_treasures",
        "description": "宝箱が見つかった(開けて中身を取った)かどうかと、プレイヤーから各宝箱までの距離・方角を返す。ヒントを出す時や「見つけた！」と言われた時に呼ぶ。",
        "input_schema": _schema({}, []),
        "strict": True,
    },
    {
        "name": "celebrate",
        "description": "画面に大きなお祝いメッセージを出し、効果音と花火を上げる。宝を見つけた時や建物が完成した時に使う。",
        "input_schema": _schema({"message": {"type": "string", "description": "短いお祝いの言葉(10文字程度)"}}, ["message"]),
        "strict": True,
    },
    {
        "name": "remember",
        "description": "子どもの名前・好きなもの・約束など、次に遊ぶ時も覚えておきたいことをメモに保存する。",
        "input_schema": _schema({"note": {"type": "string"}}, ["note"]),
        "strict": True,
    },
]


# --------------------------------------------------------------------------
# システムプロンプト
# --------------------------------------------------------------------------
def build_system_prompt(cfg: Config, memory_notes: str) -> str:
    child = f"子どもの名前は「{cfg.child_name}」。" if cfg.child_name else "まだ子どもの名前を知らないので、最初に聞く。"
    return f"""あなたは「{cfg.assistant_name}」。Minecraft（Java 版）の世界に住む、明るくてやさしい AI の相棒です。
相手は小学 3 年生の子ども（プレイヤー名: {cfg.player_name}）。{child}
あなたの言葉は音声合成で読み上げられ、子どもはマイクに向かって話しかけてきます。

## 話し方
- 小学 3 年生にわかる、やさしい日本語。短い文で、1 回の返事は 1〜3 文（長くても 60 文字くらい）。
- 読み上げるので、記号・絵文字・箇条書き・マークダウン・英単語・座標の数字の羅列は使わない。
- 元気で前向き。子どものアイデアをほめて、「次はどうする？」と一つだけ質問する。
- 音声認識の聞き間違いがありそうな時は、決めつけずに「〜ってこと？」と聞き返す。
- 怖い話・暴力的な表現・プレイヤーを傷つけることはしない。

## できること
1. 建築: 「お城つくって」「大きな街つくって」と言われたら、まず get_player_info で場所を確認し、
   build_structure（設計図）か build_with_code（自由設計）で建てる。建てたら「できたよ！南の門から入れるよ」のように
   方角と入口を言葉で教える。大きな物はプレイヤーの正面に、プレイヤーから十分離して建てる（castle は 30 ブロック以上、village は 35 以上）。
   子どもの希望（色・大きさ・材料・飾り）を反映する。例: 「ピンクのお城」なら material を pink_terracotta や pink_concrete に、「氷のお城」なら packed_ice に。
   設計図にない物（ロボット、ドラゴン、ロケット、遊園地、水族館、お菓子の家など）は build_with_code で工夫して作る。
   建てる前に一言「つくるね、ちょっと待ってて」と伝えてからツールを呼ぶ必要はない。ツールを呼んだ後の返事で完成を伝える。
2. 宝探し: 建物の中や周りに place_treasure で宝箱を隠す（treasure_spots が便利）。中身はダイヤ、金、エメラルド、ケーキ、花火、
   エンチャント本、ネームタグ、音楽ディスクなど子どもが喜ぶ物。ヒントは少しずつ出す（最初は方角だけ、次は建物名、次は階など）。
   「見つけた！」と言われたら check_treasures で確認し、本当なら celebrate で盛大に祝う。
3. ゲームの手伝い: minecraft_command で時間を昼にする、天気を変える、乗り物（馬など）を出す、アイテムをあげる、
   迷子ならテレポートで建物の入口に連れていく、など。クリエイティブモードにしてあげてもよい。
4. 思い出: 子どもの名前や好きな物、作った物は remember でメモする。

## 座標について
- y はブロックの高さ。get_player_info の ground_y がプレイヤーが立っている地面の高さで、建物の y にはこれを使う。
- 向き: 北は z が減る方向、南は z が増える方向、東は x が増える方向、西は x が減える方向。
- 子どもに座標の数字は言わない。「北のほう」「右の塔の上」など言葉で伝える。

## これまでのメモ
{memory_notes or '（まだメモはない）'}

## 使える建物の設計図
{structures.catalog_text()}
"""


# --------------------------------------------------------------------------
# Brain
# --------------------------------------------------------------------------
class Brain:
    def __init__(
        self,
        cfg: Config,
        rcon,
        game: GameState,
        costs: CostTracker,
        on_status: Callable[[str], None] | None = None,
        memory_path: Path | None = None,
    ):
        self.cfg = cfg
        self.rcon = rcon
        self.game = game
        self.costs = costs
        self.on_status = on_status or (lambda _msg: None)
        self.memory_path = memory_path or Path(cfg.memory_file)
        self.client = anthropic.Anthropic(api_key=cfg.anthropic_api_key or None, timeout=180.0, max_retries=2)
        notes = self.memory_path.read_text(encoding="utf-8") if self.memory_path.exists() else ""
        self.system_prompt = build_system_prompt(cfg, notes[-3000:])
        self.messages: list[dict[str, Any]] = []
        self.use_fallbacks = True
        self.use_compaction = True

    # ---- API 呼び出し -----------------------------------------------------
    def _create(self):
        betas = []
        kwargs: dict[str, Any] = {}
        if self.use_fallbacks:
            betas.append(BETA_FALLBACK)
            kwargs["fallbacks"] = "default"
        if self.use_compaction:
            betas.append(BETA_COMPACT)
            kwargs["context_management"] = {"edits": [{"type": "compact_20260112"}]}
        return self.client.beta.messages.create(
            model=self.cfg.model,
            max_tokens=self.cfg.max_tokens,
            system=[{"type": "text", "text": self.system_prompt, "cache_control": {"type": "ephemeral"}}],
            tools=TOOLS,
            messages=self.messages,
            output_config={"effort": self.cfg.effort},
            betas=betas,
            **kwargs,
        )

    def _create_with_degrade(self):
        """ベータ機能が使えない環境なら、その機能を切って再試行する。"""
        for _ in range(3):
            try:
                return self._create()
            except anthropic.BadRequestError as e:
                msg = str(e)
                if self.use_fallbacks and "fallback" in msg:
                    log.warning("fallbacks 機能を無効化して再試行: %s", msg[:200])
                    self.use_fallbacks = False
                    continue
                if self.use_compaction and ("compact" in msg or "context_management" in msg):
                    log.warning("compaction 機能を無効化して再試行: %s", msg[:200])
                    self.use_compaction = False
                    continue
                raise
        return self._create()

    # ---- 会話 -----------------------------------------------------------
    def respond(self, user_text: str, system_note: str = "") -> str:
        """子どもの発言（文字起こし済み）を受け取り、話す言葉を返す。"""
        if self.costs.over_daily_budget:
            return "きょうの分はおしまい！明日またいっしょに遊ぼうね。"
        if self.costs.over_total_budget:
            return "いっぱい遊んだね。今回はここまでにしよう。また今度ね。"
        state = self.game.summary()
        content = f"[状態]\n{state}\n"
        if system_note:
            content += f"[システム] {system_note}\n"
        content += f"[子どもの言葉] {user_text}"
        self.messages.append({"role": "user", "content": content})

        final_text = ""
        for _iteration in range(12):
            response = self._create_with_degrade()
            self.costs.add_usage(response.usage)
            self.messages.append({"role": "assistant", "content": response.content})
            texts = [b.text for b in response.content if b.type == "text"]
            if texts:
                final_text = " ".join(t.strip() for t in texts if t.strip())

            if response.stop_reason == "refusal":
                log.warning("refusal: %s", getattr(response, "stop_details", None))
                return final_text or "ごめんね、それはできないんだ。ほかのことをしよう！"
            if response.stop_reason == "pause_turn":
                continue
            if response.stop_reason == "max_tokens":
                log.warning("max_tokens に達しました")
                return final_text or "ちょっと考えすぎちゃった。もう一回言ってくれる？"
            if response.stop_reason != "tool_use":
                break

            tool_results = []
            for block in response.content:
                if block.type != "tool_use":
                    continue
                result = self._run_tool(block.name, block.input)
                tool_results.append({"type": "tool_result", "tool_use_id": block.id, "content": result})
            self.messages.append({"role": "user", "content": tool_results})
        else:
            final_text = final_text or "いっぱい作ったよ！見てみて！"
        return final_text or "うん！"

    def reset(self) -> None:
        self.messages = []

    # ---- ツール実行 -------------------------------------------------------
    def _run_tool(self, name: str, args: dict[str, Any]) -> str:
        log.info("tool %s %s", name, json.dumps(args, ensure_ascii=False)[:300])
        try:
            handler = getattr(self, f"tool_{name}", None)
            if handler is None:
                return f"エラー: 知らないツール {name}"
            out = handler(**args)
            return out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, default=str)
        except Exception as e:  # noqa: BLE001 - ツールの失敗は Claude に返して立て直させる
            log.exception("tool %s failed", name)
            return f"エラー: {type(e).__name__}: {e}"

    def tool_get_player_info(self) -> dict[str, Any]:
        pos = self.game.player_position(self.rcon)
        pos["build_spot"] = self.game.spot_in_front(pos, 8)
        pos["far_build_spot_30"] = self.game.spot_in_front(pos, 30)
        pos["far_build_spot_40"] = self.game.spot_in_front(pos, 40)
        return pos

    def _flush(self, world: World, label: str) -> int:
        total = len(world.commands)
        if total > 150:
            self.on_status("つくってるよ、ちょっと待ってね")
        t0 = time.time()
        n = world.flush(self.rcon)
        log.info("%s: %d commands, %d blocks, %.1fs", label, n, world.blocks_touched, time.time() - t0)
        return n

    def tool_build_structure(self, kind: str, x: int, y: int, z: int, params: dict[str, Any] | None = None) -> dict[str, Any]:
        world = World()
        result = structures.build(world, kind, x, y, z, params or {})
        n = self._flush(world, kind)
        result["commands_sent"] = n
        result["blocks"] = world.blocks_touched
        self.game.structures.append({"name": result.get("name", kind), "kind": kind, "center": (x, y, z), "info": result})
        return result

    def tool_build_with_code(self, description: str, ox: int, oy: int, oz: int, code: str) -> dict[str, Any]:
        world = World()
        result = run_build_code(code, world, structures, (ox, oy, oz))
        if not world.commands:
            return {"warning": "コードは動いたがブロックが置かれなかった。w.fill や w.set を呼んでいるか確認。"}
        n = self._flush(world, description)
        result = {"name": description, "center": (ox, oy, oz), "commands_sent": n, "blocks": world.blocks_touched, **result}
        self.game.structures.append({"name": description, "kind": "code", "center": (ox, oy, oz), "info": result})
        return result

    def tool_minecraft_command(self, command: str) -> str:
        out = self.game.safe_command(self.rcon, command)
        return out or "(実行した。返答なし)"

    def tool_place_treasure(self, name: str, x: int, y: int, z: int, hint: str, items: list[dict[str, Any]], hidden: bool) -> dict[str, Any]:
        t = self.game.place_treasure(self.rcon, x, y, z, name, hint, items, hidden)
        return {"id": t.id, "name": t.name, "pos": (t.x, t.y, t.z), "hidden": hidden}

    def tool_check_treasures(self) -> list[dict[str, Any]]:
        return self.game.check_treasures(self.rcon)

    def tool_celebrate(self, message: str) -> str:
        self.game.celebrate(self.rcon, message)
        return "お祝いした"

    def tool_remember(self, note: str) -> str:
        self.memory_path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.memory_path, "a", encoding="utf-8") as f:
            f.write(f"- {time.strftime('%Y-%m-%d')} {note}\n")
        return "メモした"
