@echo off
chcp 65001 >nul
cd /d %~dp0
if not exist server.jar (
  echo server.jar がありません。https://www.minecraft.net/ja-jp/download/server から
  echo サーバーをダウンロードして、このフォルダに server.jar という名前で置いてください。
  pause
  exit /b 1
)
if not exist eula.txt (
  echo eula=true> eula.txt
)
if not exist server.properties (
  copy server.properties.example server.properties >nul
)
java -Xmx3G -Xms1G -jar server.jar nogui
pause
