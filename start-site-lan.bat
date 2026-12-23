@echo off
setlocal
set "PRINT_CONTACT_LAN_HOST="
rem Prefer active LAN adapters with an IPv4 gateway. Skip isolated virtual switches.
for /f "delims=" %%I in ('powershell.exe -NoProfile -NonInteractive -Command ^
    "[Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -in 'Ethernet','Wireless80211' } | ForEach-Object { $ip = $_.GetIPProperties(); if ($ip.GatewayAddresses.Address.AddressFamily -contains 'InterNetwork') { $ip.UnicastAddresses.Address } } | Where-Object { $_.AddressFamily -eq 'InterNetwork' } | Select-Object -First 1 -ExpandProperty IPAddressToString"') do set "PRINT_CONTACT_LAN_HOST=%%I"
if not defined PRINT_CONTACT_LAN_HOST (
    echo No active Wi-Fi or Ethernet connection with an IPv4 gateway found.
    echo Connect to your local network and try again.
    pause
    exit /b 1
)
call "%~dp0start-site.bat"
exit /b %errorlevel%
