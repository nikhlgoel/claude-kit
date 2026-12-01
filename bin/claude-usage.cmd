@echo off
rem claude-usage - token usage per Claude profile. "claude-usage" = text; "claude-usage html" = open the dashboard.
setlocal
set NODE_OPTIONS=--max-old-space-size=4096
if /i "%~1"=="html" (node "%~dp0claude-usage.js" --html --open) else (node "%~dp0claude-usage.js" %*)
endlocal

