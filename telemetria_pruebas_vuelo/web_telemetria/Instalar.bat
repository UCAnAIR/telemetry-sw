@echo off
chcp 65001 >nul
title Instalar UCA^&Air Telemetria
cd /d "%~dp0"
echo.
echo  === Instalando UCA^&Air Telemetria ===
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  [1/3] Instalando Node.js LTS con winget. Si Windows pide permiso, acepta.
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  set "PATH=%PATH%;%ProgramFiles%\nodejs"
) else (
  echo  [1/3] Node.js ya esta instalado.
)
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  No se pudo instalar Node.js. Cierra esta ventana y vuelve a abrir Instalar.bat.
  echo  Si sigue fallando, instalalo a mano desde https://nodejs.org ^(version LTS^).
  pause
  exit /b 1
)
echo  [2/3] Instalando las librerias del asistente ^(necesita internet^)...
cd asistente
call npm install
if errorlevel 1 (
  echo  Ha fallado npm install. Revisa la conexion a internet y vuelve a ejecutar Instalar.bat.
  pause
  exit /b 1
)
if not exist .env copy .env.example .env >nul
cd ..
echo  [3/3] Creando el acceso directo en el escritorio...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$w=New-Object -ComObject WScript.Shell; $s=$w.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\UCAAir Telemetria.lnk'); $s.TargetPath='%~dp0Iniciar.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%SystemRoot%\System32\SHELL32.dll,13'; $s.Save()"
echo.
echo  Listo. La IA usara tu plan de Claude ^(Pro^): ahora se abre "Conectar cuenta Claude.bat"
echo  para iniciar sesion con esa cuenta. No hace falta clave de API ni pagar nada aparte.
echo  ^(Si algun dia prefieres una clave de API, pegala en asistente\.env detras de ANTHROPIC_API_KEY=^)
echo  Despues, cada vez que quieras usarlo: doble clic en "UCAAir Telemetria" del escritorio.
echo.
pause
call "%~dp0Conectar cuenta Claude.bat"
