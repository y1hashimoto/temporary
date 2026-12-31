@echo off
chcp 65001 >nul
cd /d %~dp0
call .venv\Scripts\activate.bat
echo マイクを使わず、キーボードで話しかけるモードです。
python -m mcai.main --text
pause
