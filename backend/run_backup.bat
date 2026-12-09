@echo off
cd /d "%~dp0"
set "LOG=..\backups\backup_log.txt"
if not exist "..\backups" mkdir "..\backups"
for %%I in ("%LOG%") do if %%~zI GTR 5242880 move /Y "%LOG%" "%LOG%.old" >nul 2>&1
set "PY=python"
if exist "..\venv_build\Scripts\python.exe" set "PY=..\venv_build\Scripts\python.exe"
"%PY%" backup.py >> "%LOG%" 2>&1