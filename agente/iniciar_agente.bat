@echo off
cd /d "%~dp0"
:loop
python agente.py
echo O agente parou. Reiniciando em 10 segundos...
timeout /t 10 /nobreak >nul
goto loop
