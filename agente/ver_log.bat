@echo off
cd /d "%~dp0"
title Agente Controle de Acesso - acompanhando
echo Mostrando o que o agente esta fazendo (Ctrl+C para fechar esta janela; o agente continua rodando).
echo.
powershell -NoProfile -Command "Get-Content -Path 'agente.log' -Wait -Tail 40 -Encoding UTF8"
