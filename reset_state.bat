@echo off
echo Rapsheet Reset + Clean
echo =====================
echo.

cd /d "D:\Projects\Rapsheet"

rem --- Reset app data ---
if exist "%APPDATA%\Rapsheet\state" (
  rmdir /s /q "%APPDATA%\Rapsheet\state"
  echo [OK] App state wiped -- next launch will show first-time setup.
) else (
  echo [..] No app state to reset.
)

echo.

rem --- Clean project build artifacts ---
set CLEANED=0

if exist "dist" (
  rmdir /s /q "dist"
  set /a CLEANED+=1
)

if exist ".electron-dist" (
  rmdir /s /q ".electron-dist"
  set /a CLEANED+=1
)

if exist "build\icon.ico" (
  del /q "build\icon.ico" >nul 2>&1
  set /a CLEANED+=1
)

if %CLEANED% gtr 0 (
  echo [OK] Project cleaned (%CLEANED% item^(s^)).
) else (
  echo [..] Nothing to clean.
)

echo.
echo Done. Installers in release\ are kept.
echo Next time you need to build: npm run dist:win:all