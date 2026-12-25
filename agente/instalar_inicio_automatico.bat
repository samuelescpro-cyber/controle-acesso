@echo off
cd /d "%~dp0"
echo Feche a janela do agente se ela estiver aberta (o iniciar_agente.bat).
echo O Windows vai pedir permissao de administrador.
echo.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File ""%~dp0instalar_inicio_automatico.ps1""'"
