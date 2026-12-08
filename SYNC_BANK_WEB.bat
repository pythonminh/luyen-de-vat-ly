@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
where git >nul 2>&1
if errorlevel 1 (
 echo Can cai Git for Windows truoc.
 goto done
)
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
 echo Ban ZIP khong co lich su Git. Hay clone nhanh github-pages-classroom truoc:
 echo git clone -b github-pages-classroom https://github.com/pythonminh/luyen-de-vat-ly.git
 goto done
)
python scripts\sync_bank_web.py --publish
if errorlevel 1 echo Dong bo that bai. Kiem tra thong bao loi o tren.
:done
pause
