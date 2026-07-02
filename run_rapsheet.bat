@echo off
setlocal
cd /d "%~dp0"

if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" -m rapsheet.app
    exit /b 0
)

python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo Python 3.11+ is required.
    pause
    exit /b 1
)

python -m venv .venv
if %errorlevel% neq 0 (
    echo Failed to create virtual environment.
    pause
    exit /b 1
)

call ".venv\Scripts\activate.bat"
python -m pip install --upgrade pip
python -m pip install -e .
if %errorlevel% neq 0 (
    echo Failed to install Rapsheet.
    pause
    exit /b 1
)

start "" ".venv\Scripts\pythonw.exe" -m rapsheet.app
