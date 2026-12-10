@echo off
setlocal
set "PRINT_CONTACT_LAN_HOST=192.168.3.63"
call "%~dp0start-site.bat"
exit /b %errorlevel%
