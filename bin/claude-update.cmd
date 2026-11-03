@echo off
rem claude-update [<profile>|all] [-Check] [-Force] [-DryRun] - restart/check Claude Desktop profiles (see claude-update.ps1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0claude-update.ps1" %*
