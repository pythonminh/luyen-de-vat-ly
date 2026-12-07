@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv
  if errorlevel 1 python -m venv .venv
  if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" -c "import flask,waitress,segno,fitz" >nul 2>&1
if errorlevel 1 (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" launcher.py
if errorlevel 1 goto fail
exit /b 0
:fail
echo Error. Install Python 3.12 and see details above.
pause
exit /b 1
