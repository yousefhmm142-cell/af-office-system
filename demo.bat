@echo off
rem Invented demo data (branches, people, attendance, payroll, tasks, messages, generation) to try the system.
rem For the test computer only: never run it on the company's real server.
rem Demo data is made around the day it is added. When it gets old (today looks empty),
rem run this file again and answer Y to rebuild it for today.
if not "%~1"=="run" (
  cmd /k ""%~f0" run"
  exit /b
)
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\need.ps1"
if errorlevel 1 goto :eof
cd /d "%~dp0backend"
rem The demo data is only allowed in the local environment: this window only, the .env file stays as it is.
set "APP_ENV=local"
cmd /c php artisan migrate --force --no-ansi
if errorlevel 1 goto migratefailed
echo Adding demo data... (about half a minute)
cmd /c php artisan app:demo
if errorlevel 3 goto old
if errorlevel 1 goto demofailed
goto done

:old

echo.
echo Demo data already exists, made on an earlier day.
echo Rebuild it for today? This ERASES everything in this test database and starts again.
choice /c YN /m "Rebuild demo data (Y = yes, N = no)"
if errorlevel 2 goto :eof
echo Erasing the test database and adding fresh demo data... (about half a minute)
cmd /c php artisan migrate:fresh --force --no-ansi
if errorlevel 1 goto migratefailed
cmd /c php artisan app:demo
if errorlevel 1 goto demofailed

:done
echo.
echo Demo accounts use the code 123456  (mgmt.demo, hr.demo, gaza.manager, camp2.c1)
goto :eof

:migratefailed
echo.
echo ERROR: updating the database tables failed (the message is above).
echo No demo data was added. Send a photo of this window to the developers.
goto :eof

:demofailed
echo.
echo ERROR: adding demo data failed (the message is above).
echo Send a photo of this window to the developers.
goto :eof
