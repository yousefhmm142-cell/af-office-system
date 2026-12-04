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
cd /d "%~dp0backend"
cmd /c php artisan migrate --force
echo Adding demo data... (about half a minute)
cmd /c php artisan app:demo
if not errorlevel 3 goto done

echo.
echo Demo data already exists, made on an earlier day.
echo Rebuild it for today? This ERASES everything in this test database and starts again.
choice /c YN /m "Rebuild demo data (Y = yes, N = no)"
if errorlevel 2 goto :eof
echo Erasing the test database and adding fresh demo data... (about half a minute)
cmd /c php artisan migrate:fresh --force
cmd /c php artisan app:demo

:done
echo.
echo Demo accounts use the code 123456  (mgmt.demo, hr.demo, gaza.manager, camp2.c1)
goto :eof
