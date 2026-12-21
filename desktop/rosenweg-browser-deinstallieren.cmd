@echo off
rem Rosenweg Browser entfernen. Das Profil bleibt; ganz entfernen: mit -ProfilLoeschen aufrufen.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0rosenweg-browser-installieren.ps1" -Deinstallieren %*
echo.
pause
