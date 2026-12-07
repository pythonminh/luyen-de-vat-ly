@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
 echo Run START_LOP_HOC.bat first.
 pause
 exit /b 1
)
".venv\Scripts\python.exe" publish_classroom.py
pause
