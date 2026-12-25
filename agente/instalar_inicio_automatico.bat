@echo off
cd /d "%~dp0"
echo Feche a janela do agente se ela estiver aberta. O Windows vai pedir permissao de administrador.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar_inicio_automatico.ps1"
