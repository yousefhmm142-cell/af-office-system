@echo off
rem ===== AF Office: update and start =====
rem The script copies itself to TEMP and runs from there: git may replace start.bat while updating,
rem and Windows reads a running .bat line by line, so changing it mid-run used to scramble the steps.
rem php, composer and npm run in their own cmd (cmd /c): some installs ship them as .bat files
rem that would otherwise end this window half way.
if not "%~1"=="run" (
  copy /y "%~f0" "%TEMP%\af-office-start.bat" >nul
  cmd /k ""%TEMP%\af-office-start.bat" run "%~dp0.""
  exit /b
)
chcp 65001 >nul
title AF Office - start
set "ROOT=%~f2"
cd /d "%ROOT%"
set "BRANCH=claude/beautiful-maxwell-6keez7"
set "LOG=%ROOT%\start-log.txt"
echo AF Office start %date% %time% > "%LOG%"

echo.
echo ===== AF Office: update and start =====
echo Folder: %ROOT%
echo (everything is also written to start-log.txt)
echo.

echo [1/7] Getting the latest version from GitHub...
git fetch origin "%BRANCH%" >> "%LOG%" 2>&1
if errorlevel 1 goto pullfailed
git checkout -- frontend/package-lock.json >> "%LOG%" 2>&1
rem Local edits to tracked files are kept in "git stash" (not lost), then the folder matches GitHub exactly.
git stash push -m "start.bat backup %date% %time%" >> "%LOG%" 2>&1
git checkout -f -B "%BRANCH%" "origin/%BRANCH%" >> "%LOG%" 2>&1
if errorlevel 1 goto pullfailed
for /f %%c in ('git rev-parse --short HEAD') do echo       version %%c

echo [2/7] Settings and MySQL...
cmd /c php tools\prepare.php >> "%LOG%" 2>&1
if errorlevel 2 goto nomysql
if errorlevel 1 goto failed

echo [3/7] Server libraries (composer), this can take a few minutes...
cd /d "%ROOT%\backend"
cmd /c composer install --no-interaction >> "%LOG%" 2>&1
if errorlevel 1 goto failed
findstr /r /c:"^APP_KEY=base64" .env >nul
if errorlevel 1 (
  cmd /c php artisan key:generate --force >> "%LOG%" 2>&1
  if errorlevel 1 goto failed
)

echo [4/7] Database tables...
cmd /c php artisan migrate --force >> "%LOG%" 2>&1
if errorlevel 1 goto failed
cmd /c php artisan optimize:clear >> "%LOG%" 2>&1

echo [5/7] Interface libraries (npm), this can take a few minutes...
cd /d "%ROOT%\frontend"
cmd /c npm install --no-audit --no-fund >> "%LOG%" 2>&1
if errorlevel 1 goto failed

echo [6/7] Starting the server and the interface...
rem Close windows left from an earlier run, so the new ones can use ports 8000 and 5173.
taskkill /fi "WINDOWTITLE eq AF Office - server*" /t /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq AF Office - interface*" /t /f >nul 2>&1
start "AF Office - server - keep open" /d "%ROOT%\backend" cmd /k php artisan serve --host=127.0.0.1 --port=8000
start "AF Office - interface - keep open" /d "%ROOT%\frontend" cmd /k npm run dev -- --host 127.0.0.1 --port 5173 --strictPort

echo [7/7] Opening the browser...
timeout /t 10 /nobreak >nul
start "" http://127.0.0.1:5173

echo.
echo Done. Two new windows are open: keep them open while you work.
echo To stop the system, close those two windows.
echo You can close this window.
goto :eof

:pullfailed
echo.
echo ERROR: could not get the latest version from GitHub. Check the internet, then run start.bat again.
echo ---- last lines of the log ----
powershell -NoProfile -Command "Get-Content '%LOG%' -Tail 25"
goto :eof

:nomysql
echo.
echo ERROR: MySQL is not running.
echo Open Laragon, press "Start All", then run start.bat again.
goto :eof

:failed
echo.
echo ERROR: a step failed. Send a photo of this window, or send the file start-log.txt
echo ---- last lines of the log ----
powershell -NoProfile -Command "Get-Content '%LOG%' -Tail 25"
goto :eof
