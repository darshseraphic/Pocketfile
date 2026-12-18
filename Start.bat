@echo off
setlocal EnableExtensions
chcp 65001 >nul
title PocketFiles 1.2.0 - Windows Native Setup

set "PROJECT_ROOT=%~dp0"
set "INSTALLER=%PROJECT_ROOT%native-host\windows\Install-NativeHost.ps1"

echo.
echo ==============================================
echo       POCKETFILES 1.2.0 - WINDOWS SETUP
echo ==============================================
echo.

if not exist "%PROJECT_ROOT%manifest.json" (
    echo ERROR: manifest.json was not found. Run this file from the PocketFiles project folder.
    pause
    exit /b 1
)
if not exist "%INSTALLER%" (
    echo ERROR: Native host installer was not found:
    echo %INSTALLER%
    pause
    exit /b 1
)

set "EXTENSION_ID="
set /p "EXTENSION_ID=PocketFiles extension ID (32 letters a-p): "
if not defined EXTENSION_ID (
    echo ERROR: An extension ID is required.
    pause
    exit /b 1
)

set "PF_EXTENSION_ID=%EXTENSION_ID%"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "if ($env:PF_EXTENSION_ID -notmatch '^[a-p]{32}$') { Write-Host 'ERROR: Extension ID must be 32 characters using letters a through p.' -ForegroundColor Red; exit 2 }"
if errorlevel 1 (
    pause
    exit /b 2
)

set "BROWSER=%~1"
if /I "%BROWSER%"=="Edge" goto browser_ok
if /I "%BROWSER%"=="Chrome" goto browser_ok

echo.
echo Select browser:
echo   1. Google Chrome
echo   2. Microsoft Edge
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
echo Browser: %BROWSER%
echo Checking .NET 10 SDK and building the native host...
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%INSTALLER%" -ExtensionId "%EXTENSION_ID%" -Browser "%BROWSER%"
set "INSTALL_EXIT=%ERRORLEVEL%"

echo.
if not "%INSTALL_EXIT%"=="0" (
    echo PocketFiles setup failed. The previous registered host should remain active.
    pause
    exit /b %INSTALL_EXIT%
)
echo ==============================================
echo  POCKETFILES NATIVE HOST INSTALLED SUCCESSFULLY
echo ==============================================
echo.
echo Reload PocketFiles on the %BROWSER% extensions page.
echo Existing approved folders are preserved.
echo Browser indexing data is kept for browser mode only.
echo.
pause
exit /b 0
