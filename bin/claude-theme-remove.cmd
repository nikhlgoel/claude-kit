@echo off
rem claude-theme-remove - take the theme system out and keep Claude as it is. -Yes = no questions, -DryRun = only show.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0claude-theme-remove.ps1" %*
