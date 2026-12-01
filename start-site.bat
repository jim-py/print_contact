@echo off
setlocal
where.exe npm.cmd >nul 2>&1
if errorlevel 1 (
    echo npm was not found. Install Node.js 22.12 or newer and run this file again.
    pause
    exit /b 1
)

pushd "%~dp0"
if errorlevel 1 (
    echo Could not open the project folder.
    pause
    exit /b 1
)

call :install server
if errorlevel 1 goto failed
call :install client
if errorlevel 1 goto failed

set "PORT=3002"
set "PRINT_CONTACT_HOST=127.0.0.1"
call npm.cmd --prefix client run dev
if errorlevel 1 goto failed
popd
exit /b 0

:install
call npm.cmd --prefix %1 ls --depth=0 --include=dev >nul 2>&1
if not errorlevel 1 exit /b 0
echo Installing %1 dependencies...
call npm.cmd --prefix %1 ci --include=dev --no-audit --no-fund
exit /b %errorlevel%

:failed
popd
echo Site stopped with an error. See the output above.
pause
exit /b 1
