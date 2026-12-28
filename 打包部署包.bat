@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   ============================================
echo    瞬连 · 国内静态托管部署包
echo   ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [打包] 未检测到 Node.js，请先安装 Node.js 22 或更高版本。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   [打包] 首次运行：正在安装平台依赖...
  call npm install
  if errorlevel 1 (
    echo   [打包] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo   [打包] 正在构建瞬连（含游戏子应用）...
call npm run build
if errorlevel 1 (
  echo.
  echo   [打包] 构建失败，请查看上方日志。
  pause
  exit /b 1
)

if not exist "部署包" mkdir "部署包"
if exist "部署包\瞬连平台-部署包.zip" del "部署包\瞬连平台-部署包.zip"
if exist "部署包\坦克对战-完整版.zip" del "部署包\坦克对战-完整版.zip"

echo   [打包] 正在压缩平台站 dist...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Compress-Archive -Path 'dist\*' -DestinationPath '部署包\瞬连平台-部署包.zip' -Force"
if errorlevel 1 (
  echo   [打包] 平台站压缩失败，请确认系统 PowerShell 可用。
  pause
  exit /b 1
)

echo   [打包] 正在压缩坦克对战完整版...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Compress-Archive -Path 'games\tank-arena\dist\*' -DestinationPath '部署包\坦克对战-完整版.zip' -Force"
if errorlevel 1 (
  echo   [打包] 完整版压缩失败，请确认系统 PowerShell 可用。
  pause
  exit /b 1
)

echo.
echo   已生成两个部署包：
echo   - 部署包\瞬连平台-部署包.zip    （对应 sunlian 平台站）
echo   - 部署包\坦克对战-完整版.zip    （对应 trank 完整版）
echo   把对应压缩包内全部文件上传到国内静态托管平台即可。
echo   注意：平台站必须连同 sw.js 一起上传，并让用户刷新一次页面。
echo.
pause