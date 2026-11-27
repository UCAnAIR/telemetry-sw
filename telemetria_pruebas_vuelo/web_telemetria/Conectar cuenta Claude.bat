@echo off
chcp 65001 >nul
title Conectar la cuenta de Claude (plan Pro)
cd /d "%~dp0asistente"
if not exist "node_modules\.bin\claude.cmd" (
  echo.
  echo  Falta Claude Code. Ejecuta primero Iniciar.bat con internet ^(instala las librerias^).
  echo.
  pause
  exit /b 1
)
rem Sin claves de API en esta ventana: la sesion tiene que ser la del plan, no de pago aparte.
set "ANTHROPIC_API_KEY="
set "ANTHROPIC_AUTH_TOKEN="
echo.
echo  ===  Conectar tu cuenta de Claude  ===
echo.
echo  La IA del asistente usara tu plan Pro: gasta de los mismos limites que tu chat de Claude
echo  y no se paga nada aparte.
echo.
echo   1. Al pulsar una tecla se abre el navegador con la pagina de Claude.
echo   2. Inicia sesion con la cuenta de Claude con plan Pro o Max que vaya a usar la IA
echo      ^(la tuya o la de un companero^).
echo      Si el navegador ya tiene abierta OTRA cuenta en claude.ai, sal de ella antes, o copia
echo      el enlace que sale aqui y pegalo en una ventana de incognito.
echo      NO uses una cuenta de Console ^(platform.claude.com / console.anthropic.com^):
echo      esa se cobra aparte por uso.
echo   3. Pulsa "Autorizar". Si el navegador te ensena un codigo, copialo, pegalo aqui y pulsa Intro.
echo   4. Cuando ponga "Login successful", pulsa Intro.
echo.
echo  La sesion se guarda en tu usuario de Windows ^(no en la carpeta del proyecto^).
echo.
pause
call "node_modules\.bin\claude.cmd" auth login
echo.
call "node_modules\.bin\claude.cmd" auth status --text
if errorlevel 1 (
  echo.
  echo  No se ha completado el inicio de sesion. Vuelve a abrir este archivo y repite los pasos.
) else (
  echo.
  echo  Listo. Si el asistente ya estaba abierto, en un minuto lo detecta solo
  echo  ^(o cierralo y abre Iniciar.bat^). En la web veras "IA: tu plan Claude".
)
echo.
pause
