@echo off
setlocal
echo AtherCrypt Reset + Clean
echo =====================
echo.

cd /d "%~dp0"
call npm.cmd run reset:state
if errorlevel 1 exit /b %errorlevel%

call npm.cmd run clean
if errorlevel 1 exit /b %errorlevel%

echo.
echo Done. Installers in release\ are kept.
echo Next time you need to build: npm run dist:win:all
endlocal
