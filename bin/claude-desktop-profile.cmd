@echo off
rem claude-desktop-profile list | add <name> | desktop <name>  - standalone Claude Desktop profile launcher
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0claude-desktop-profile.ps1" %*
