@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONUNBUFFERED=1
title LOP HOC THAY MINH - ADMIN
echo [Khoi dong] Kiem tra Python va thu vien...
if not exist ".venv-live\Scripts\python.exe" (
  where py >nul 2>&1
  if not errorlevel 1 (
    py -3 -m venv .venv-live
  ) else (
    python -m venv .venv-live
  )
)
if not exist ".venv-live\Scripts\python.exe" goto fail
".venv-live\Scripts\python.exe" -c "import flask,waitress,fitz" >nul 2>&1
if errorlevel 1 (
  echo Cai thu vien lan dau...
  ".venv-live\Scripts\python.exe" -m pip install flask waitress pymupdf
  if errorlevel 1 goto fail
)
echo Khi hoi URL hoc sinh, nhan Enter neu dung LAN.
echo Dat mat khau ADMIN tu 12 ky tu, go hai lan. Ky tu se khong hien khi go.
".venv-live\Scripts\python.exe" -m classroom.live_server
if errorlevel 1 goto fail
goto done
:fail
echo.
echo ADMIN chua khoi dong thanh cong. Chup anh dong loi phia tren de kiem tra.
echo Neu thieu Python, cai Python 3.11 tro len va bat Add Python to PATH.
echo Khong xoa thu muc du lieu LopHocThayMinh.
:done
pause
