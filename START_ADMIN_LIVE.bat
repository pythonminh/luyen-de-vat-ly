@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
py -3 -m venv .venv-live
if errorlevel 1 goto fail
.venv-live\Scripts\python.exe -m pip install flask waitress pymupdf
if errorlevel 1 goto fail
.venv-live\Scripts\python.exe -m classroom.live_server
:fail
pause
