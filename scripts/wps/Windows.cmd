@echo off
setlocal
set "whenClicked="
if "%~1"=="" set "whenClicked=-NoPause"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0Windows.ps1" %whenClicked% %*
set "result=%errorlevel%"
if "%result%"=="0" goto done
for /f "tokens=2 delims=:" %%C in ('chcp') do set "previousCodePage=%%C"
chcp 65001 >nul
echo 操作未完成，请查看上方提示。请先将整个安装包解压到同一目录。
echo 如果 PowerShell 提示禁止运行脚本或要求签名，请联系管理员按单位规定安装。本程序不会修改执行策略。
if defined previousCodePage chcp %previousCodePage% >nul
:done
if defined whenClicked pause
exit /b %result%
