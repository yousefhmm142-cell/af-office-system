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
rem PHP and Node must be found before anything else (a message in Arabic explains how).
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\tools\need.ps1" -Node
if errorlevel 1 goto :eof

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

echo [4/7] Database: backup copy, then new tables...
rem Stop the server of an earlier run first: nobody may use the site while the tables change.
taskkill /fi "WINDOWTITLE eq AF Office - server*" /t /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq AF Office - interface*" /t /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq AF Office - scheduler*" /t /f >nul 2>&1
cmd /c php "%ROOT%\tools\backup.php" > "%TEMP%\af-office-backup.txt" 2>&1
set "BACKUPERR=%errorlevel%"
type "%TEMP%\af-office-backup.txt"
type "%TEMP%\af-office-backup.txt" >> "%LOG%"
if not "%BACKUPERR%"=="0" goto backupfailed
cmd /c php artisan optimize:clear >> "%LOG%" 2>&1
cmd /c php artisan migrate --force --no-ansi > "%TEMP%\af-office-migrate.txt" 2>&1
set "MIGRATEERR=%errorlevel%"
type "%TEMP%\af-office-migrate.txt" >> "%LOG%"
if not "%MIGRATEERR%"=="0" goto migratefailed
rem Every migration must be applied; otherwise the site does not open.
cmd /c php artisan migrate:status --pending --no-ansi > "%TEMP%\af-office-pending.txt" 2>&1
findstr /r /c:"Pending" "%TEMP%\af-office-pending.txt" >nul
if not errorlevel 1 (
  type "%TEMP%\af-office-pending.txt" >> "%LOG%"
  copy /y "%TEMP%\af-office-pending.txt" "%TEMP%\af-office-migrate.txt" >nul
  goto migratefailed
)
echo       tables are up to date

echo [5/7] Interface libraries (npm), this can take a few minutes...
cd /d "%ROOT%\frontend"
cmd /c npm install --no-audit --no-fund >> "%LOG%" 2>&1
if errorlevel 1 goto failed

rem Settings, routes and views are cached once: the server starts each request far faster.
cd /d "%ROOT%\backend"
cmd /c php artisan optimize >> "%LOG%" 2>&1
cd /d "%ROOT%\frontend"
rem The interface is built once and served ready-made (the dev server compiles hundreds of files in the browser and is very slow).
echo [5b/7] Building the interface (one minute, makes the system much faster)...
cmd /c npx vite build >> "%LOG%" 2>&1
if errorlevel 1 goto failed

echo [6/7] Starting the server and the interface...
rem Close windows left from an earlier run, so the new ones can use ports 8000 and 5173.
taskkill /fi "WINDOWTITLE eq AF Office - server*" /t /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq AF Office - interface*" /t /f >nul 2>&1
taskkill /fi "WINDOWTITLE eq AF Office - scheduler*" /t /f >nul 2>&1
rem PHP keeps its compiled code in memory (opcache): without it every request re-reads hundreds of Laravel files, which is slow on Windows.
start "AF Office - server - keep open" /d "%ROOT%\backend\public" cmd /k php -d zend_extension=opcache -d opcache.enable=1 -d opcache.enable_cli=1 -d opcache.memory_consumption=256 -d opcache.validate_timestamps=0 -S 127.0.0.1:8000 ..\vendor\laravel\framework\src\Illuminate\Foundation\resources\server.php
start "AF Office - interface - keep open" /d "%ROOT%\frontend" cmd /k npm run preview -- --host 127.0.0.1 --port 5173 --strictPort
rem The scheduler runs timed jobs (late-report, mass-absence and late-task notices every 15 minutes).
start "AF Office - scheduler - keep open" /min /d "%ROOT%\backend" cmd /k php artisan schedule:work

echo [7/7] Opening the browser...
timeout /t 10 /nobreak >nul
start "" http://127.0.0.1:5173

echo.
echo Done. Three new windows are open (the scheduler one is minimized): keep them open while you work.
echo To stop the system, close those three windows.
echo You can close this window.
goto :eof

:pullfailed
echo.
echo ERROR: could not get the latest version from GitHub. Check the internet, then run start.bat again.
echo ---- last lines of the log ----
powershell -NoProfile -Command "Get-Content '%LOG%' -Tail 25"
goto :eof

:backupfailed
echo.
echo ERROR: could not save a backup copy of the database, so the tables were NOT changed.
echo The site was not started. Check that MySQL is running in Laragon, then run start.bat again.
echo If it happens again, send the file start-log.txt
goto :eof

:migratefailed
echo.
echo ERROR: updating the database tables failed. The site was NOT started,
echo so nobody works on a half-updated database.
echo ---- the database message ----
powershell -NoProfile -Command "Get-Content '%TEMP%\af-office-migrate.txt' | Where-Object { $_.Trim() -ne '' } | Select-Object -Last 40"
echo -------------------------------
echo A copy of the database from before this update is in backend\storage\app\backups
echo Send a photo of this window, or the file start-log.txt, to the developers.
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
