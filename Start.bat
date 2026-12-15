@echo off
setlocal EnableExtensions
chcp 65001 >nul
title PocketFiles - Windows Native Setup

echo.
echo ==============================================
echo       PocketFiles Windows Native Setup
echo ==============================================
echo.
echo Open the browser extensions page and copy the PocketFiles extension ID.
echo.

set "EXTENSION_ID="
set /p "EXTENSION_ID=PocketFiles extension ID: "
if not defined EXTENSION_ID (
    echo.
    echo ERROR: An extension ID is required.
    pause
    exit /b 1
)

set "BROWSER=Chrome"
if /I "%~1"=="Edge" set "BROWSER=Edge"
if /I "%~1"=="Chrome" set "BROWSER=Chrome"

if not exist "%~dp0native-host\windows\Install-NativeHost.ps1" (
    echo.
    echo ERROR: The native host installer was not found.
    echo Run Start.bat from the extracted PocketFiles project folder.
    pause
    exit /b 1
)

echo.
echo Browser: %BROWSER%
echo Building and registering the PocketFiles native host...
echo.

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0native-host\windows\Install-NativeHost.ps1" -ExtensionId "%EXTENSION_ID%" -Browser "%BROWSER%"
set "INSTALL_EXIT=%ERRORLEVEL%"

echo.
if not "%INSTALL_EXIT%"=="0" (
    echo PocketFiles native host setup failed. Review the error above.
    pause
    exit /b %INSTALL_EXIT%
)

echo ==============================================
echo  PocketFiles native host installed successfully
echo ==============================================
echo.
echo Next: reload PocketFiles on the %BROWSER% extensions page,
echo then open PocketFiles and choose Connect folder.
echo.
pause
exit /b 0
