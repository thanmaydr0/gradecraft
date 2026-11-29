@echo off
cd /d "%~dp0"
if not exist venv\Scripts\python.exe py -m venv venv
venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 exit /b 1
call npm ci
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
echo Setup complete. Run start-demo.cmd.
