@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv
  if errorlevel 1 python -m venv .venv
  if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" -c "import flask,fitz,segno,bleach,bs4,waitress,sympy,cryptography" >nul 2>&1
if errorlevel 1 (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt -r classroom/requirements.txt -r classroom/requirements-lan.txt
  if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" classroom_lan.py
if errorlevel 1 goto fail
exit /b 0
:fail
echo ERROR. Install Python 3.12 and read the error above.
pause
exit /b 1
