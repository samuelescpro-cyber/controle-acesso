@echo off
cd /d "%~dp0"
echo Instalando as bibliotecas do agente...
python -m pip install -r requirements.txt
if not exist config.json copy config.exemplo.json config.json >nul
echo.
echo Pronto. Agora abra o config.json no Bloco de Notas e preencha os dados.
pause
