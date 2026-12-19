@echo off
setlocal EnableExtensions
chcp 65001 >nul
title PocketFiles 1.4.5 - Guided Setup

set "PROJECT_ROOT=%~dp0"
set "SETUP_SCRIPT=%PROJECT_ROOT%Setup-PocketFiles.ps1"
cd /d "%PROJECT_ROOT%"

echo.
echo ================================================================
echo              POCKETFILES 1.4.5 - GUIDED SETUP
echo ================================================================
echo Running Start.bat: "%~f0"
echo Project folder:    "%PROJECT_ROOT%"
echo.

if not exist "%PROJECT_ROOT%manifest.json" (
    echo ERROR: manifest.json was not found in this folder.
    echo Extract the complete PocketFiles ZIP, then run Start.bat from
    echo the extracted Pocketfile folder containing manifest.json.
    echo.
    pause
    exit /b 1
)
if not exist "%SETUP_SCRIPT%" (
    echo ERROR: Setup-PocketFiles.ps1 was not found beside Start.bat.
    echo The package is incomplete or files from different versions were mixed.
    echo Re-extract the complete PocketFiles 1.4.5 ZIP.
    echo.
    pause
    exit /b 1
)
where powershell.exe >nul 2>&1
if errorlevel 1 (
    echo ERROR: Windows PowerShell 5.1 or later was not found.
    echo.
    pause
    exit /b 1
)

set "BROWSER=%~1"
if /I "%BROWSER%"=="Chrome" goto browser_ok
if /I "%BROWSER%"=="Edge" goto browser_ok
set "BROWSER="

echo Select the browser where you want to load PocketFiles:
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
    echo.
    pause
    exit /b 2
)

:browser_ok
echo.
echo Selected browser: %BROWSER%
echo.
echo IMPORTANT:
echo   - The browser will NOT be opened automatically.
echo   - This setup will NOT launch Chrome or Edge.
echo   - It will print the extensions URL for you to open manually.
echo   - Keep this terminal window open while loading the extension.
echo   - When you return, press ENTER here to continue to the Extension ID prompt.
echo.
echo Starting automated PocketFiles setup for %BROWSER%...
echo Starting the verbose setup from the folder shown above...
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%SETUP_SCRIPT%" -Browser "%BROWSER%" -Verbose
set "SETUP_EXIT=%ERRORLEVEL%"

echo.
if not "%SETUP_EXIT%"=="0" (
    echo ================================================================
    echo                POCKETFILES SETUP FAILED
echo ================================================================
    echo Check the error above. Make sure this is the 1.4.5 Start.bat
    echo and Setup-PocketFiles.ps1 from the SAME extracted folder.
    echo.
    pause
    exit /b %SETUP_EXIT%
)
echo ================================================================
echo              POCKETFILES SETUP COMPLETED
echo ================================================================
echo Return to the extensions page and click Reload on PocketFiles.
echo.
pause
exit /b 0
