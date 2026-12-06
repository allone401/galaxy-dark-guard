@echo off
rem Galaxy Dark Guard - Windows double-click launcher. Closing this window stops it.
chcp 65001 >nul
title Galaxy Dark Guard
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 goto oldnode

echo Galaxy Dark Guard 를 켜요. 브라우저가 자동으로 열려요. 이 창을 닫으면 꺼져요.
echo.
node scripts\dev.mjs --open --setup
echo.
pause
exit /b 0

:nonode
echo Node.js 가 설치되어 있지 않아요.
echo 열리는 페이지에서 LTS 버전을 설치한 뒤, 이 파일을 다시 더블클릭해 주세요.
start "" "https://nodejs.org/ko"
pause
exit /b 1

:oldnode
echo Node.js %NODE_MAJOR% 버전이 설치되어 있어요. 20 이상이 필요해요.
echo 열리는 페이지에서 LTS 버전을 설치한 뒤, 이 파일을 다시 더블클릭해 주세요.
start "" "https://nodejs.org/ko"
pause
exit /b 1
