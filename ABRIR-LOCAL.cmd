@echo off
cd /d "%~dp0"
set NEXT_TELEMETRY_DISABLED=1
set MZ_LOCAL_WEB_QA=
set MZ_RUNTIME_PROFILE=
set MZ_PUBLIC_ORIGIN=
set MZ_RUTH_ORIGIN=
set MZ_TEST_SMTP_ENABLED=
echo Abra http://127.0.0.1:41751 no navegador. Ctrl+C encerra.
node "D:\dev\marizverso.com\node_modules\next\dist\bin\next" start --hostname 127.0.0.1 --port 41751
