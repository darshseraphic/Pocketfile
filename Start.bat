@echo off
setlocal EnableExtensions
chcp 65001 >nul
title PocketFiles 1.3.1 - Quick Setup

set "PROJECT_ROOT=%~dp0"
set "SETUP_SCRIPT=%PROJECT_ROOT%Setup-PocketFiles.ps1"

if not exist "%PROJECT_ROOT%manifest.json" (
    echo ERROR: manifest.json was not found.
    echo Extract the complete PocketFiles release ZIP and run Start.bat from its root folder.
    pause
    exit /b 1
)
if not exist "%SETUP_SCRIPT%" (
    echo ERROR: Setup-PocketFiles.ps1 was not found.
    pause
    exit /b 1
)

set "BROWSER=%~1"
if /I "%BROWSER%"=="Chrome" goto browser_ok
if /I "%BROWSER%"=="Edge" goto browser_ok

echo.
echo ==============================================
echo       POCKETFILES 1.3.1 - QUICK SETUP
echo ==============================================
echo.
echo  Select your browser:
echo    1. Google Chrome
echo    2. Microsoft Edge
set "BROWSER_CHOICE="
set /p "BROWSER_CHOICE=Enter 1 or 2 [1]: "
if not defined BROWSER_CHOICE set "BROWSER_CHOICE=1"
if "%BROWSER_CHOICE%"=="1" set "BROWSER=Chrome"
if "%BROWSER_CHOICE%"=="2" set "BROWSER=Edge"
if not defined BROWSER (
    echo ERROR: Choose 1 for Chrome or 2 for Edge.
    pause
    exit /b 2
)

:browser_ok
echo.
echo Starting automated PocketFiles setup for %BROWSER%...
echo The setup will obtain the precompiled Native Host and detect the extension ID.
echo A one-time browser confirmation may be required to load the unpacked extension.
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%SETUP_SCRIPT%" -Browser "%BROWSER%"
set "SETUP_EXIT=%ERRORLEVEL%"

echo.
if not "%SETUP_EXIT%"=="0" (
    echo PocketFiles setup did not complete. Review the error above.
    pause
    exit /b %SETUP_EXIT%
)
echo ==============================================
echo       POCKETFILES SETUP COMPLETE
echo ==============================================
echo.
pause
exit /b 0
