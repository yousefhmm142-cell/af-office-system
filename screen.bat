@echo off
rem ===== AF Office: office screen =====
rem Opens the general manager's board full screen (kiosk) in Chrome or Edge, on this computer.
rem Run start.bat first. To leave the screen press Alt+F4. Changes nothing in git.
rem The computer does not sleep while the screen is open (this small window keeps it awake).
title AF Office - screen
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File "%~dp0tools\office-screen.ps1" %*
