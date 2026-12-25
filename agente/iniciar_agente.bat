@echo off
cd /d "%~dp0"
title Agente Controle de Acesso
python agente.py
echo.
echo O agente parou. Se o inicio automatico estiver instalado, ele ja esta rodando em segundo plano.
pause
