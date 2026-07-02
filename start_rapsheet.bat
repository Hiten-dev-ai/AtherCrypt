@echo off
cd /d "%~dp0"
if /i "%~1"=="hidden" (
  npm.cmd run dev:hidden
  exit /b %errorlevel%
)
npm.cmd run dev
