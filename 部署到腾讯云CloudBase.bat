@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   ============================================
echo    瞬连 · 部署到腾讯云 CloudBase（国内免费额度）
echo   ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [部署] 未检测到 Node.js，请先安装 Node.js 22 或更高版本。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo   [部署] 首次运行：正在安装平台依赖...
  call npm install
  if errorlevel 1 (
    echo   [部署] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo   [部署] 正在构建瞬连（含游戏子应用）...
call npm run build
if errorlevel 1 (
  echo.
  echo   [部署] 构建失败，请查看上方日志。
  pause
  exit /b 1
)

set "ENV_ID=%~1"
if "%ENV_ID%"=="" set /p ENV_ID=请输入 CloudBase 环境 ID（在腾讯云开发控制台查看）:
if "%ENV_ID%"=="" (
  echo   [部署] 未填写环境 ID，已取消。
  pause
  exit /b 1
)

echo.
echo   [部署] 首次使用会打开浏览器进行腾讯云授权登录...
call npx --yes -p @cloudbase/cli tcb login
if errorlevel 1 (
  echo.
  echo   [部署] 登录失败或被取消，请重试。
  pause
  exit /b 1
)

echo.
echo   [部署] 正在上传 dist/ 到环境：%ENV_ID%
call npm run deploy:cloudbase -- "%ENV_ID%"
if errorlevel 1 (
  echo.
  echo   [部署] 上传失败，请确认环境已开通「静态网站托管」。
  pause
  exit /b 1
)

echo.
echo   部署完成，访问地址：
echo   https://%ENV_ID%.tcloudbaseapp.com/
echo.
pause