@echo off
setlocal
pushd "%~dp0structure" || exit /b 1
echo ZBPDF - Offline self-test. No PDF or API key is used.
"python\python.exe" -I -B -u "check.py" CPU --verify --report
set "code=%ERRORLEVEL%"
if "%code%"=="2" echo Review the sample differences in Results.
if "%code%"=="1" echo Check the kit architecture, extraction and Microsoft Visual C++ v14 runtime.
popd
if /i not "%~1"=="--quiet" pause
exit /b %code%
