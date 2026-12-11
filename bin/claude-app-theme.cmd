@echo off
rem claude-app-theme <profile> [-Status] [-Remove] - paint your /backdrop theme over the WHOLE window of a profile that runs its own Claude Desktop build
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0claude-app-theme.ps1" %*
