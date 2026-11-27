@echo off
chcp 65001 >nul
title Gabriel - UCA^&Air Telemetria (no cierres esta ventana mientras la uses)
set "RAIZ=%~dp0"
cd /d "%~dp0asistente"
where node >nul 2>nul
if errorlevel 1 (
  echo  Falta Node.js. Ejecuta primero Instalar.bat.
  pause
  exit /b 1
)
rem Si falta alguna libreria (por ejemplo, las nuevas del plan de Claude), se instalan.
if not exist "node_modules\@anthropic-ai\claude-agent-sdk" (
  echo  Faltan librerias, instalando ^(necesita internet^)...
  call npm install
)
if not exist .env copy .env.example .env >nul
rem Con clave de API en .env no hace falta conectar la cuenta.
set "HAYCLAVE="
for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"ANTHROPIC_API_KEY=" .env 2^>nul') do if not "%%b"=="" set "HAYCLAVE=1"
if not defined HAYCLAVE call :cuenta
start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:8787"
node servidor.mjs
echo.
echo  El asistente se ha parado.
pause
exit /b 0

:cuenta
setlocal
set "ANTHROPIC_API_KEY="
set "ANTHROPIC_AUTH_TOKEN="
if exist "node_modules\.bin\claude.cmd" call "node_modules\.bin\claude.cmd" auth status >nul 2>nul
if exist "node_modules\.bin\claude.cmd" if not errorlevel 1 (endlocal & exit /b 0)
endlocal
echo.
echo  La IA usa tu plan de Claude, pero la cuenta todavia no esta conectada en este portatil.
choice /c SN /m "  Abrir ahora Conectar cuenta Claude"
if errorlevel 2 exit /b 0
start "Conectar cuenta Claude" /wait cmd /c ""%RAIZ%Conectar cuenta Claude.bat""
exit /b 0
