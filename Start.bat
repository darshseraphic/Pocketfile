@echo off
setlocal EnableExtensions
chcp 65001 >nul
title PocketFiles 1.4.5 - Guided Setup

set "PROJECT_ROOT=%~dp0"
set "SETUP_SCRIPT=%PROJECT_ROOT%Setup-PocketFiles.ps1"

if not exist "%PROJECT_ROOT%manifest.json" (
    echo.
    echo ERROR: manifest.json was not found.
    echo Extract the complete PocketFiles ZIP, then run Start.bat from the extracted Pocketfile folder.
    pause
    exit /b 1
)
if not exist "%SETUP_SCRIPT%" (
    echo.
    echo ERROR: Setup-PocketFiles.ps1 was not found.
    echo The PocketFiles package is incomplete.
    pause
    exit /b 1
)

where powershell.exe >nul 2>&1
if errorlevel 1 (
    echo.
    echo ERROR: Windows PowerShell was not found.
    echo PocketFiles setup requires Windows PowerShell 5.1 or later.
    pause
    exit /b 1
)

set "BROWSER=%~1"
if /I "%BROWSER%"=="Chrome" goto browser_ok
if /I "%BROWSER%"=="Edge" goto browser_ok

echo.
echo =================================================
echo          POCKETFILES 1.4.5 - GUIDED SETUP
echo =================================================
echo.
echo Select the browser where you want to load PocketFiles:
echo.
echo   1. Google Chrome
echo   2. Microsoft Edge
echo.
set "BROWSER_CHOICE="
set /p "BROWSER_CHOICE=Enter 1 or 2 [1]: "
if not defined BROWSER_CHOICE set "BROWSER_CHOICE=1"
if "%BROWSER_CHOICE%"=="1" set "BROWSER=Chrome"
if "%BROWSER_CHOICE%"=="2" set "BROWSER=Edge"
if not defined BROWSER (
    echo.
    echo ERROR: Choose 1 for Chrome or 2 for Edge.
    pause
    exit /b 2
)

:browser_ok
echo.
echo Starting the guided PocketFiles setup for %BROWSER%.
echo Dependency checks and setup diagnostics will be shown in verbose mode.
echo The browser will NOT be opened automatically; you will open its extensions page yourself.
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%SETUP_SCRIPT%" -Browser "%BROWSER%" -Verbose
set "SETUP_EXIT=%ERRORLEVEL%"

echo.
if not "%SETUP_EXIT%"=="0" (
    echo =================================================
    echo       POCKETFILES SETUP DID NOT COMPLETE
    echo =================================================
    echo Review the message above, correct the issue, and run Start.bat again.
    pause
    exit /b %SETUP_EXIT%
)
echo =================================================
echo         POCKETFILES SETUP COMPLETE
echo =================================================
echo.
pause
exit /b 0
