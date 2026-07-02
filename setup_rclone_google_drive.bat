@echo off
setlocal
cd /d "%~dp0"

where rclone >nul 2>&1
if %errorlevel% neq 0 (
    echo rclone was not found. Install rclone first, then rerun this setup.
    pause
    exit /b 1
)

echo This opens rclone's Google Drive configuration flow.
echo Recommended remote name: rapsheet_drive
echo After setup, edit .rapsheet\device.json and set google_drive.remote to that name.
echo.
rclone config
