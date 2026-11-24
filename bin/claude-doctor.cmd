@echo off
rem claude-doctor.cmd - audit (and with -Fix, repair) the multi-profile Claude setup. Usage: claude-doctor [-Fix] [-PruneOldApps]
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0claude-doctor.ps1" %*
