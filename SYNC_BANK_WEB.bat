@echo off
cd /d "%~dp0"
python scripts\sync_bank_web.py --publish
pause
