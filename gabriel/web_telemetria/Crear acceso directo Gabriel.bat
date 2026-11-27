@echo off
rem Crea (o rehace) el acceso directo "Gabriel" del escritorio, con su icono.
rem No borra nada: si tienes el antiguo "UCAAir Telemetria", borralo tu a mano.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$w=New-Object -ComObject WScript.Shell; $s=$w.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Gabriel.lnk'); $s.TargetPath='%~dp0Iniciar.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='%~dp0web\assets\gabriel.ico'; $s.Save()"
echo.
echo  Listo: en el escritorio tienes el acceso directo "Gabriel" con su icono.
echo  Si tenias el antiguo "UCAAir Telemetria", ya puedes borrarlo.
echo.
pause
