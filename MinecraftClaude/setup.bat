@echo off
chcp 65001 >nul
cd /d %~dp0
echo ============================================
echo  MinecraftClaude セットアップ
echo ============================================
where python >nul 2>nul
if errorlevel 1 (
  echo Python が見つかりません。https://www.python.org/downloads/ から Python 3.11 以上を
  echo インストールしてください（"Add python.exe to PATH" にチェック）。
  pause
  exit /b 1
)
if not exist .venv (
  echo 仮想環境を作成しています...
  python -m venv .venv
)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt
if not exist config.yaml (
  copy config.example.yaml config.yaml >nul
  echo.
  echo config.yaml を作成しました。メモ帳で開いて API キーとプレイヤー名を書き込んでください。
)
echo.
echo セットアップ完了。次は check.bat で接続を確認してください。
pause
