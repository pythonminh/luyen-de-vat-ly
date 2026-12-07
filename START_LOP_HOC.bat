@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv
  if errorlevel 1 python -m venv .venv
  if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" -c "import waitress, flask, segno, fitz, cryptography, sympy" >nul 2>&1
if errorlevel 1 (
  ".venv\Scripts\python.exe" -m pip install -r requirements-local.txt
  if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" local_server.py
if errorlevel 1 goto fail
exit /b 0
:fail
echo Startup failed. Install Python 3.12 and check the error above.
pause
exit /b 1
