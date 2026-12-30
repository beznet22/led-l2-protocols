@echo off
rem LED Wall bootstrap - double-click me on a fresh Windows laptop.
rem 1) If bundled MinGit bash sits next to me (release zip / USB), use it.
rem 2) Else use an already-downloaded payload in %LOCALAPPDATA%\LEDWall.
rem 3) Else download the latest GitHub release zip with built-in curl/tar.
setlocal
set "REPO=beznet22/led-l2-protocols"
set "TAG_LATEST_URL=https://api.github.com/repos/%REPO%/releases/latest"
set "ZIP_URL=https://github.com/%REPO%/releases/download"
set "PAYLOAD=%LOCALAPPDATA%\LEDWall"
set "HERE=%~dp0"

rem --- find bash: bundled next to this file first ---
if exist "%HERE%portablegit\bin\bash.exe" set "BASH=%HERE%portablegit\bin\bash.exe"
if not defined BASH if exist "%HERE%mingit\bin\bash.exe" set "BASH=%HERE%mingit\bin\bash.exe"
if not defined BASH if exist "%PAYLOAD%\portablegit\bin\bash.exe" set "BASH=%PAYLOAD%\portablegit\bin\bash.exe"
if not defined BASH if exist "%PAYLOAD%\mingit\bin\bash.exe" set "BASH=%PAYLOAD%\mingit\bin\bash.exe"
if not defined BASH if exist "C:\Program Files\Git\bin\bash.exe" set "BASH=C:\Program Files\Git\bin\bash.exe"
if not defined BASH if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" set "BASH=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"

rem --- decide where the setup script lives ---
set "SCRIPT="
if exist "%HERE%led-wall-setup" if defined BASH goto :have_bash_local
goto :find_payload

:have_bash_local
set "SCRIPT=%HERE%led-wall-setup"
goto :run

:find_payload
if exist "%PAYLOAD%\led-wall-setup" goto :have_payload
rem --- download latest release zip ---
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
if exist "%PAYLOAD%\portablegit\bin\bash.exe" set "BASH=%PAYLOAD%\portablegit\bin\bash.exe"
if not defined BASH if exist "%PAYLOAD%\mingit\bin\bash.exe" set "BASH=%PAYLOAD%\mingit\bin\bash.exe"
if not defined BASH if exist "C:\Program Files\Git\bin\bash.exe" set "BASH=C:\Program Files\Git\bin\bash.exe"
if not defined BASH if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" set "BASH=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"

:have_payload
set "SCRIPT=%PAYLOAD%\led-wall-setup"

:run
if not defined BASH (
  echo.
  echo No bash found. Either extract the release zip ^(it bundles MinGit^)
  echo or install Git for Windows, then run this again.
  pause
  exit /b 1
)
if not exist "%SCRIPT%" (
  echo Setup script not found: %SCRIPT%
  pause
  exit /b 1
)
"%BASH%" "%SCRIPT%" %*
if errorlevel 1 pause
exit /b %errorlevel%

:download_fail
echo.
echo Download failed. Check internet connection, or extract led-wall-release.zip
echo manually next to install.cmd and run this again.
pause
exit /b 1
