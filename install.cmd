@echo off
rem LED Wall bootstrap - double-click me on a fresh Windows laptop.
rem 1) If led-wall-setup.exe sits next to me (release zip / USB), run it.
rem 2) Else use an already-downloaded payload in %LOCALAPPDATA%\LEDWall.
rem 3) Else download the latest GitHub release zip with built-in curl/tar.
rem Legacy fallback: old zips with the bash installer + bundled PortableGit.
setlocal
set "REPO=beznet22/led-l2-protocols"
set "TAG_LATEST_URL=https://api.github.com/repos/%REPO%/releases/latest"
set "ZIP_URL=https://github.com/%REPO%/releases/download"
set "PAYLOAD=%LOCALAPPDATA%\LEDWall"
set "HERE=%~dp0"

rem --- compiled setup app: bundled next to this file first ---
if exist "%HERE%led-wall-setup.exe" goto :run_here_exe
if exist "%PAYLOAD%\led-wall-setup.exe" goto :run_payload_exe
goto :download

:run_here_exe
"%HERE%led-wall-setup.exe" %*
if errorlevel 1 pause
exit /b %errorlevel%

:run_payload_exe
"%PAYLOAD%\led-wall-setup.exe" %*
if errorlevel 1 pause
exit /b %errorlevel%

:download
echo LED Wall Setup - downloading latest release...
if not exist "%PAYLOAD%" mkdir "%PAYLOAD%"
set "ZIP=%PAYLOAD%\update.zip"
curl.exe -fsSL "%TAG_LATEST_URL%" -o "%PAYLOAD%\release.json" || goto :download_fail
for /f "usebackq tokens=2 delims=:," %%t in (`findstr /c:"tag_name" "%PAYLOAD%\release.json"`) do set "TAG=%%t"
set "TAG=%TAG:"=%"
if not defined TAG goto :download_fail
curl.exe -L --fail -o "%ZIP%" "%ZIP_URL%/%TAG%/led-wall-release.zip" || goto :download_fail
tar -xf "%ZIP%" -C "%PAYLOAD%" || goto :download_fail
echo Extracted release %TAG% to %PAYLOAD%
if exist "%PAYLOAD%\led-wall-setup.exe" goto :run_payload_exe

rem --- legacy fallback: bash installer from old releases ---
set "BASH="
if exist "%PAYLOAD%\portablegit\bin\bash.exe" set "BASH=%PAYLOAD%\portablegit\bin\bash.exe"
if not defined BASH if exist "%PAYLOAD%\mingit\bin\bash.exe" set "BASH=%PAYLOAD%\mingit\bin\bash.exe"
if not defined BASH if exist "C:\Program Files\Git\bin\bash.exe" set "BASH=C:\Program Files\Git\bin\bash.exe"
if not defined BASH if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" set "BASH=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
if not defined BASH (
  echo.
  echo Downloaded payload has no led-wall-setup.exe and no bash was found.
  echo Extract led-wall-release.zip manually and run led-wall-setup.exe from it.
  pause
  exit /b 1
)
"%BASH%" "%PAYLOAD%\led-wall-setup" %*
if errorlevel 1 pause
exit /b %errorlevel%

:download_fail
echo.
echo Download failed. Check internet connection, or extract led-wall-release.zip
echo manually next to install.cmd and run led-wall-setup.exe from it.
pause
exit /b 1
