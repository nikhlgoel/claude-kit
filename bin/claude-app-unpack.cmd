@echo off
rem claude-app-unpack <profile> [-Check] [-Force] [-DryRun] [-NoRestart] - run a profile on its own newer Claude Desktop build
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0claude-app-unpack.ps1" %*

