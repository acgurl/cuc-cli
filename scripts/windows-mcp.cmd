@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows-mcp.ps1" %*
exit /b %ERRORLEVEL%
