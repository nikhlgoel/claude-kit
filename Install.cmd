@echo off
rem Double-click to install the Claude multi-profile kit (asks before each optional step).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-ClaudeKit.ps1" %*
echo.
pause
