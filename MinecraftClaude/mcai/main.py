"""起動スクリプト。

  python -m mcai.main            # 音声で遊ぶ
  python -m mcai.main --text     # キーボードで文字を打って試す（マイク不要）
  python -m mcai.main --check    # 接続チェック（サーバー・VOICEVOX・API キー・マイク）
"""
from __future__ import annotations

import argparse
import logging
import sys
import time
from pathlib import Path

from .config import load_config
from .costs import CostTracker
from .game import GameState
from .rcon import Rcon, RconError

BASE = Path(__file__).resolve().parent.parent


def setup_logging(log_dir: Path) -> None:
    log_dir.mkdir(parents=True, exist_ok=True)
    logfile = log_dir / time.strftime("mcai_%Y%m%d_%H%M%S.log")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[logging.FileHandler(logfile, encoding="utf-8")],
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("anthropic").setLevel(logging.WARNING)


def check(cfg) -> int:
    ok = True
    print("=== 接続チェック ===")
    print(f"モデル: {cfg.model} / effort: {cfg.effort} / 予算: 全期間 ${cfg.budget_usd} / 1日 {cfg.daily_budget_jpy:,.0f}円")
    print("Claude API キー:", "あり" if cfg.anthropic_api_key else "なし ← config.yaml か環境変数 ANTHROPIC_API_KEY に設定")
    ok &= bool(cfg.anthropic_api_key)
    if cfg.stt_backend == "openai":
        print("OpenAI API キー(音声認識):", "あり" if cfg.openai_api_key else "なし ← OPENAI_API_KEY に設定")
        ok &= bool(cfg.openai_api_key)
    else:
        print(f"音声認識: {cfg.stt_backend}")
    print(f"プレイヤー名: {cfg.player_name or '未設定 ← config.yaml の player_name に設定'}")
    ok &= bool(cfg.player_name)
    try:
        r = Rcon(cfg.rcon_host, cfg.rcon_port, cfg.rcon_password)
        r.connect()
        out = r.command("list")
        print(f"Minecraft サーバー (RCON {cfg.rcon_host}:{cfg.rcon_port}): OK → {out.strip()[:80]}")
        r.close()
    except Exception as e:  # noqa: BLE001
        print(f"Minecraft サーバー: NG ({e})")
        ok = False
    try:
        import requests

        v = requests.get(f"{cfg.voicevox_url}/version", timeout=3).text
        print(f"VOICEVOX: OK (version {v.strip()})")
    except Exception as e:  # noqa: BLE001
        print(f"VOICEVOX: NG ({type(e).__name__}) ← VOICEVOX を起動してください（なければ Windows 標準音声で代用）")
    try:
        from .audio import list_input_devices

        devs = list_input_devices()
        print("マイク:", "; ".join(devs[:5]) if devs else "見つかりません")
    except Exception as e:  # noqa: BLE001
        print(f"マイク: 確認できません ({e})")
    print("=== 結果:", "OK! run.bat で開始できます" if ok else "NG の項目を直してください", "===")
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(BASE / "config.yaml"))
    ap.add_argument("--text", action="store_true", help="マイクを使わずキーボードで入力する")
    ap.add_argument("--check", action="store_true", help="接続チェックだけ行う")
    ap.add_argument("--no-tts", action="store_true", help="読み上げなし（文字だけ）")
    args = ap.parse_args(argv)

    cfg = load_config(args.config)
    if args.check:
        return check(cfg)

    setup_logging(BASE / cfg.log_dir)
    log = logging.getLogger("mcai")

    if not cfg.anthropic_api_key:
        print("ANTHROPIC_API_KEY が設定されていません。config.yaml を確認してください。")
        return 1
    if not cfg.player_name:
        print("config.yaml の player_name（お孫さんのマインクラフト名）を設定してください。")
        return 1

    # --- Minecraft -------------------------------------------------------
    rcon = Rcon(cfg.rcon_host, cfg.rcon_port, cfg.rcon_password)
    try:
        rcon.connect()
    except (OSError, RconError) as e:
        print(f"Minecraft サーバーに接続できません: {e}")
        print("サーバーを起動し、server.properties の enable-rcon / rcon.password を確認してください。")
        return 1
    rcon.command("gamerule sendCommandFeedback false")
    rcon.command("gamerule commandBlockOutput false")
    state_path = BASE / cfg.log_dir / "world_state.json"
    game = GameState.load(state_path, cfg.player_name, legacy_nbt=cfg.legacy_nbt)
    if game.treasures or game.structures:
        print(f"前回の記録を読み込みました（建物 {len(game.structures)} 件、宝箱 {len(game.treasures)} 個）")

    # --- 音声出力 -----------------------------------------------------------
    from .tts import PrintTTS, make_tts

    tts = PrintTTS() if args.no_tts else make_tts(cfg.tts_backend, url=cfg.voicevox_url,
                                                   speaker=cfg.voicevox_speaker, speed=cfg.voicevox_speed)

    def say(text: str) -> None:
        print(f"\n🤖 {cfg.assistant_name}: {text}\n")
        if cfg.show_subtitles:
            try:
                game.subtitle(rcon, cfg.assistant_name, text)
            except Exception:  # noqa: BLE001
                pass
        try:
            tts.speak(text)
        except Exception as e:  # noqa: BLE001
            log.warning("読み上げ失敗: %s", e)

    # --- 頭脳 ---------------------------------------------------------------
    from .brain import Brain

    costs = CostTracker(cfg.model, cfg.budget_usd, path=BASE / cfg.log_dir / "costs.json",
                        daily_budget_jpy=cfg.daily_budget_jpy, usd_to_jpy=cfg.usd_to_jpy)
    if costs.over_daily_budget:
        print(f"今日の上限（{cfg.daily_budget_jpy:,.0f}円）に達しているため、今日は AI を使えません。")
        print(costs.summary())
        return 1
    brain = Brain(cfg, rcon, game, costs, on_status=say, memory_path=BASE / cfg.memory_file)

    # --- 音声入力 -----------------------------------------------------------
    transcriber = None
    recorder = None
    if not args.text and cfg.stt_backend != "none":
        from .audio import Recorder
        from .stt import Transcriber

        try:
            transcriber = Transcriber(cfg.stt_backend, cfg.openai_api_key, cfg.stt_model, cfg.local_whisper_model)
            recorder = Recorder(cfg.mic_device, push_to_talk_key=cfg.push_to_talk_key, hands_free=cfg.hands_free,
                                silence_seconds=cfg.silence_seconds, max_seconds=cfg.max_record_seconds)
            if cfg.hands_free:
                print("周りの音を測っています... 1 秒静かにしてね")
                recorder.calibrate()
        except Exception as e:  # noqa: BLE001
            print(f"音声入力の準備に失敗しました ({e})。キーボード入力に切り替えます。")
            transcriber = recorder = None

    def listen() -> str | None:
        if recorder is None or transcriber is None:
            try:
                return input("⌨️  話しかける言葉を入力 > ").strip()
            except EOFError:
                return None
        audio = recorder.record()
        if audio is None:
            return ""
        seconds = len(audio) / recorder.sample_rate
        t0 = time.time()
        text = transcriber.transcribe(audio, recorder.sample_rate)
        costs.add_stt(seconds)
        log.info("stt %.1fs audio -> %r (%.1fs)", seconds, text, time.time() - t0)
        return text

    # --- 開始 ---------------------------------------------------------------
    print("=" * 60)
    print(f"  {cfg.assistant_name} を起動しました。終わるときは Ctrl+C か「おわり」と言ってね。")
    print("=" * 60)
    note = "ゲーム開始。元気にあいさつして、何を作りたいか聞いて。"
    if game.treasures or game.structures:
        note = "ゲーム再開。前に建てた物やまだ見つかっていない宝箱があれば触れつつ、元気にあいさつして、今日は何をしたいか聞いて。"
    greeting = brain.respond("（こんにちは）", system_note=note)
    say(greeting)

    try:
        while True:
            text = listen()
            if text is None:
                break
            if not text:
                print("  （聞き取れなかったよ）")
                continue
            print(f"🧒 {text}")
            if text.strip() in ("おわり", "終わり", "quit", "exit", "バイバイ"):
                say("今日はいっぱい遊んだね。またね！")
                break
            if text.strip() in ("リセット", "reset"):
                brain.reset()
                say("おぼえていることをいったん忘れて、新しく始めるね。")
                continue
            t0 = time.time()
            try:
                reply = brain.respond(text)
            except Exception as e:  # noqa: BLE001
                log.exception("respond failed")
                reply = "あれ、ちょっと調子が悪いみたい。もう一回言ってくれる？"
                print(f"  (エラー: {e})")
            say(reply)
            game.save(state_path)
            print(f"  ⏱ {time.time() - t0:.1f}s | 💰 {costs.summary()}")
            if costs.over_daily_budget:
                print(f"今日の上限（{cfg.daily_budget_jpy:,.0f}円）に達したので AI を止めます。明日また遊べます。")
                break
            if costs.over_total_budget:
                print("全期間の予算の上限に達したので AI を止めます。")
                break
    except KeyboardInterrupt:
        print("\n終了します。")
    finally:
        game.save(state_path)
        print("\n" + costs.summary())
        rcon.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
