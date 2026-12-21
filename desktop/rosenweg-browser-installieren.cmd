@echo off
rem Rosenweg Browser einrichten: Doppelklick genuegt (ohne Adminrechte). Siehe README.md.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0rosenweg-browser-installieren.ps1" %*
echo.
pause
