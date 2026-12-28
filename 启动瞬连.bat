@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   ============================================
echo    瞬连 · 游戏平台
echo   ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [瞬连] 未检测到 Node.js。
  echo   请先安装 Node.js 22 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   [瞬连] 首次运行：正在安装平台依赖...
  call npm install
  if errorlevel 1 (
    echo.
    echo   [瞬连] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo   [瞬连] 正在启动平台，首次构建游戏需要一些时间...
echo   [瞬连] 浏览器将自动打开 http://127.0.0.1:5173/
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 20; Start-Process 'http://127.0.0.1:5173/'"
call npm run dev -- --port 5173 --strictPort
pause