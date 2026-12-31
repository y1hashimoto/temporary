# MinecraftClaude — Claude といっしょに遊ぶ Minecraft の AI 相棒

小学 3 年生のお子さんが **声で話しかけるだけ** で、AI（Claude）が
お城・街・塔・迷路・ピラミッドなどを一瞬で建て、宝探しの進行役もしてくれるシステムです。

```
   🧒 「ピンクのお城つくって！」
        │ マイク → 音声認識（OpenAI gpt-4o-transcribe）
        ▼
   🧠 Claude Opus 5.6 ──→ Minecraft サーバー（RCON）にブロック配置コマンドを送信
        │                  お城を数秒で建築 / 宝箱を隠す / 花火でお祝い
        ▼
   🔊 VOICEVOX（ずんだもん等）が返事を読み上げ、ゲーム画面のチャットにも表示
```

## 構成とコスト（5 日間・最大 20 時間の目安）

| 役割 | 使うもの | 料金 |
|---|---|---|
| 頭脳（会話・設計・建築・宝探し） | Claude Opus 5.6（API） | 1 時間あたり約 1〜1.5 ドル → 20 時間で 20〜30 ドル |
| 聞き取り | OpenAI `gpt-4o-transcribe` | 話した時間 1 分 0.006 ドル → 20 時間遊んでも 2〜7 ドル |
| 読み上げ | VOICEVOX（無料・PC 内で動く） | 0 円 |
| Minecraft サーバー | 公式 server.jar（無料） | 0 円 |

合計の見込みは **25〜40 ドル（約 4,000〜6,000 円）** で、1 万円の予算に収まります。
`config.yaml` の `budget_usd`（初期値 60 ドル）を超えると AI は自動で止まります。
さらに安全のため、Claude の管理画面（platform.claude.com → Settings → Limits）でも
月の上限額を設定しておくことをおすすめします。

---

## セットアップ（おじいさま・おばあさまが 1 回だけ行う作業、30〜60 分）

### 1. このフォルダを `C:\MinecraftClaude` に置く

GitHub から ZIP をダウンロードして展開するか、`git clone` してください。
展開後、`C:\MinecraftClaude\setup.bat` が存在する状態にします。

### 2. 必要なソフトをインストール

| ソフト | 入手先 | メモ |
|---|---|---|
| Python 3.11 以上 | https://www.python.org/downloads/ | インストール時に **「Add python.exe to PATH」にチェック** |
| Java 21 | https://adoptium.net/ | Minecraft サーバーの実行に必要 |
| Minecraft サーバー | https://www.minecraft.net/ja-jp/download/server | ダウンロードした jar を `server\server.jar` という名前で保存 |
| VOICEVOX | https://voicevox.hiroshiba.jp/ | 無料の読み上げソフト。起動しておくだけで OK |

> **Java 版のバージョン**: お孫さんが遊ぶ Minecraft 本体と同じバージョンのサーバーを入れてください。
> 1.20.4 以前のサーバーを使う場合だけ `config.yaml` の `legacy_nbt: true` にします（通常は不要）。

### 3. API キーを 2 つ用意する

1. **Claude**: https://platform.claude.com/ でアカウントを作り、クレジットを購入（まず 25 ドル程度）して API キーを発行。
   同じ画面の Settings → Limits で月の上限額も設定しておくと安心です。
2. **OpenAI（音声認識用）**: https://platform.openai.com/ でアカウントを作り、5 ドル程度チャージして API キーを発行。

### 4. セットアップを実行

1. `setup.bat` をダブルクリック（Python のライブラリが入り、`config.yaml` が作られます）
2. `config.yaml` をメモ帳で開いて、次の 3 行を書き込む
   - `anthropic_api_key` … Claude の API キー
   - `openai_api_key` … OpenAI の API キー
   - `player_name` … お孫さんの Minecraft のプレイヤー名（ログイン名、大文字小文字も正確に）
3. `server\start_server.bat` をダブルクリックしてサーバーを起動（初回は 1〜2 分かかります）
   - RCON が有効化され、クリエイティブ・ピースフル・平らな世界で始まる設定になっています
   - サーバーの黒い画面は遊んでいる間ずっと開いたままにしてください
4. VOICEVOX を起動する
5. `check.bat` をダブルクリックして、すべて OK になることを確認

### 5. Minecraft で遊ぶ準備

1. お孫さんの Minecraft（Java 版）を起動
2. 「マルチプレイ」→「サーバーを追加」→ サーバーアドレスに `localhost` と入力して接続
3. `run.bat` をダブルクリックすると AI が起動し、あいさつが流れます

---

## 遊び方（お孫さん向け）

- **右の Ctrl キーを押しながら** マイクに話しかけ、話し終わったらキーを離す
  （`config.yaml` の `push_to_talk_key` で別のキーにもできます。`hands_free: true` にすると声だけで反応しますが、ヘッドセット推奨）
- 言えることの例
  - 「大きなお城つくって」「氷のお城にして」「ピンクの家がたくさんある村つくって」
  - 「迷路つくって、ゴールに宝物かくして」「ピラミッドの中に宝箱かくして」
  - 「ヒントちょうだい」「見つけた！」
  - 「ドラゴンの像つくって」「ロケットつくって」「お菓子の家つくって」（設計図にない物は AI がその場でプログラムを書いて作ります）
  - 「昼にして」「馬を出して」「ダイヤちょうだい」「迷子になった」
  - 「おわり」で終了
- AI の言葉はスピーカーから流れ、ゲーム画面のチャットにも表示されます

マイクがうまく動かないときは `run_text.bat` でキーボード入力でも遊べます。

---

## ファイル構成

```
MinecraftClaude/
├── setup.bat / check.bat / run.bat / run_text.bat   … ダブルクリックで実行
├── config.example.yaml → config.yaml                … 設定（API キーなど）
├── requirements.txt
├── memory.md            … AI が覚えたメモ（お孫さんの名前・好きな物）※自動生成
├── logs/                … 会話ログと費用の記録（costs.json）※自動生成
├── server/              … Minecraft サーバー（start_server.bat, server.properties.example）
├── mcai/
│   ├── main.py          … 起動・メインループ
│   ├── brain.py         … Claude との会話とツール（建築・宝探し・コマンド）
│   ├── structures.py    … 建物の設計図ライブラリ（お城・家・村・塔・橋・迷路・ピラミッド・虹…）
│   ├── world.py         … ブロック配置をまとめて /fill に変換（32768 ブロック制限を自動分割）
│   ├── game.py          … プレイヤー位置・宝箱・お祝い演出・危険コマンドの遮断
│   ├── rcon.py          … Minecraft RCON プロトコル
│   ├── stt.py / audio.py… 音声認識・録音
│   ├── tts.py           … VOICEVOX / Windows 音声での読み上げ
│   ├── costs.py         … 料金の集計と予算チェック
│   └── config.py
└── tests/               … 自動テスト（python -m pytest）
```

## 安全のための設計

- AI が使えるサーバーコマンドから `stop` `op` `kill`（プレイヤー）などを遮断
- サーバーはピースフル（敵が出ない）・クリエイティブ・PvP なし
- 会話は「小学 3 年生向け、短く、やさしく、怖くない」ように指示済み
- 費用は毎回画面に表示され、上限で自動停止

## うまくいかないとき

| 症状 | 対処 |
|---|---|
| `check.bat` で「Minecraft サーバー: NG」 | サーバーが起動しているか、`server.properties` の `rcon.password` と `config.yaml` の `rcon_password` が同じか確認 |
| 「プレイヤーが見つかりません」 | お孫さんがサーバーにログインしているか、`player_name` のつづりを確認 |
| VOICEVOX: NG | VOICEVOX を起動する。なくても Windows 標準の音声で読み上げます |
| 聞き取りが悪い | マイクを口に近づける。ヘッドセットが最適。`config.yaml` の `mic_device` で使うマイクを番号指定できます（`check.bat` に一覧が出ます） |
| 建物が地面に埋まる／浮く | AI に「もう少し高いところに建てて」などと言えば直します。`get_player_info` の足元の高さを基準にしています |
| 費用を抑えたい | `model: "claude-sonnet-5-6"` にすると約半分になります |

## 開発者向け

```bash
pip install -r requirements.txt
python -m pytest            # Minecraft や API なしで動くテスト
python -m mcai.main --text --no-tts   # 文字だけで動作確認
```
