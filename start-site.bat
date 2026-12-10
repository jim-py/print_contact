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

if not defined PGHOST set "PGHOST=127.0.0.1"
if not defined PGPORT set "PGPORT=5432"
if not defined PGUSER set "PGUSER=print_contact_test"
if not defined PGDATABASE set "PGDATABASE=print_contact_test"
if not defined PGCONNECT_TIMEOUT set "PGCONNECT_TIMEOUT=5"

call :check_database
if errorlevel 1 goto failed

call :install server
if errorlevel 1 goto failed
call :install client
if errorlevel 1 goto failed

set "PORT=3002"
set "PRINT_CONTACT_HOST=127.0.0.1"
if defined PRINT_CONTACT_LAN_HOST goto lan
call npm.cmd --prefix client run dev
if errorlevel 1 goto failed
popd
exit /b 0

:lan
set "PORT=3003"
call npm.cmd --prefix client run build
if errorlevel 1 goto failed
echo Open http://%PRINT_CONTACT_LAN_HOST%:5173/ from a device on your local network.
call npm.cmd --prefix client run serve:lan
if errorlevel 1 goto failed
popd
exit /b 0

:check_database
set "flyenv_data=%LOCALAPPDATA%\Programs\FlyEnv-Data"
set "pg_bin=%flyenv_data%\env\postgresql\bin"
set "pg_data=%flyenv_data%\server\postgresql\postgresql18"
set "psql=psql.exe"
if exist "%pg_bin%\psql.exe" (
    set "psql=%pg_bin%\psql.exe"
) else (
    where.exe psql.exe >nul 2>&1
    if errorlevel 1 (
        echo psql was not found. Enable PostgreSQL in FlyEnv and add its tools to PATH.
        exit /b 1
    )
)

if "%PGHOST%:%PGPORT%"=="127.0.0.1:5432" if exist "%pg_data%\PG_VERSION" if exist "%pg_bin%\pg_isready.exe" if exist "%pg_bin%\pg_ctl.exe" (
    call :start_postgres
    if errorlevel 1 exit /b 1
)

"%psql%" -X -w -v ON_ERROR_STOP=1 -Atq -c "SELECT 1" >nul
if not errorlevel 1 exit /b 0
echo Could not connect to PostgreSQL database %PGDATABASE% at %PGHOST%:%PGPORT% as %PGUSER%.
echo Check the PostgreSQL service and the test database in FlyEnv.
exit /b 1

:start_postgres
"%pg_bin%\pg_isready.exe" -q -h 127.0.0.1 -p 5432 -t 2
if not errorlevel 2 exit /b 0
"%pg_bin%\pg_ctl.exe" status -D "%pg_data%" >nul 2>&1
if not errorlevel 1 exit /b 0
echo Starting FlyEnv PostgreSQL...
"%pg_bin%\pg_ctl.exe" start -D "%pg_data%" -l "%TEMP%\print-contact-postgres.log" -w -t 60
if not errorlevel 1 exit /b 0
echo Check "%TEMP%\print-contact-postgres.log" or start PostgreSQL from FlyEnv.
exit /b 1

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
