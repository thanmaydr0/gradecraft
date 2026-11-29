@echo off
cd /d "%~dp0"
venv\Scripts\python.exe -c "import fitz,fastapi,google.genai,reportlab" >nul 2>&1
if errorlevel 1 (
  echo Run setup-demo.cmd first.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:8000 in your browser. Press Ctrl+C to stop.
venv\Scripts\python.exe -m uvicorn api:app --host 127.0.0.1 --port 8000
