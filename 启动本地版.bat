@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   ============================================
echo    坦克对战 · 本地版
echo    仅支持人机对战，联机功能需要联网
echo   ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [本地版] 未检测到 Node.js。
  echo   请先安装 Node.js 22 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "games\tank-arena\node_modules" (
  echo   [本地版] 首次运行：正在安装游戏依赖...
  call npm install --prefix "games\tank-arena"
  if errorlevel 1 (
    echo.
    echo   [本地版] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo   [本地版] 正在构建最新本地版，请稍候...
call npm --prefix "games\tank-arena" run build
if errorlevel 1 (
  echo.
  echo   [本地版] 构建失败：请查看上方日志中的具体错误。
  pause
  exit /b 1
)

node "games\tank-arena\scripts\local-server.mjs"
pause