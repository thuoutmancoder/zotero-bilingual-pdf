@echo off
setlocal
pushd "%~dp0" || exit /b 1
chcp 65001 >nul
echo ZBPDF - Testing the bundled sample in a temporary, separate Zotero library.
echo Please wait, then look in Results for Summary.json and Spread.pdf.
"structure\python\python.exe" -I -B -u "Check\desktop_check.py"
set "code=%ERRORLEVEL%"
if not "%code%"=="0" echo Check the installed Zotero version and path, then see the latest Results folder.
popd
if /i not "%~1"=="--quiet" pause
exit /b %code%
