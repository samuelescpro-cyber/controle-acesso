@echo off
cd /d "%~dp0"
title Agente Controle de Acesso - acompanhando
if not exist "agente.log" (
  echo Ainda nao existe o arquivo agente.log nesta pasta.
  echo Isso quer dizer que o agente ainda nao rodou aqui.
  echo.
  echo Confira se o inicio automatico foi instalado ^(instalar_inicio_automatico.bat^)
  echo ou rode o iniciar_agente.bat para ver os erros na tela.
  echo.
  pause
  exit /b
)
echo Mostrando o que o agente esta fazendo. Feche esta janela quando quiser; o agente continua rodando.
echo.
powershell -NoProfile -Command "Get-Content -Path 'agente.log' -Wait -Tail 40 -Encoding UTF8"
pause
