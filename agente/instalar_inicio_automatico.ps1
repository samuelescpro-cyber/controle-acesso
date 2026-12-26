# Pede permissão de administrador se ainda não tiver (funciona com espaço no caminho)
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Start-Process powershell -Verb RunAs -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-NoExit", "-File", "`"$PSCommandPath`"")
    exit
}
# Faz o agente ligar sozinho quando o computador ligar (mesmo sem ninguém fazer login)
# e reiniciar sozinho se parar. Rode pelo arquivo instalar_inicio_automatico.bat.
$ErrorActionPreference = "Stop"
$pasta = Split-Path -Parent $PSCommandPath
$python = (Get-Command python -ErrorAction Stop).Source
if ($python -like "*WindowsApps*") {
    throw "O Python encontrado é o atalho da Microsoft Store. Instale o Python pelo python.org marcando 'Add Python to PATH'."
}

$acao = New-ScheduledTaskAction -Execute $python -Argument "`"$pasta\agente.py`"" -WorkingDirectory $pasta
$gatilho = New-ScheduledTaskTrigger -AtStartup
$gatilho.Delay = "PT45S"   # espera a rede subir
$conta = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 9999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -MultipleInstances IgnoreNew

# Libera o ramal da portaria (SIP, UDP 5060) para os faciais conseguirem ligar
Remove-NetFirewallRule -DisplayName "Agente Controle de Acesso SIP" -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName "Agente Controle de Acesso SIP" -Direction Inbound -Protocol UDP -LocalPort 5060 -Action Allow | Out-Null

Register-ScheduledTask -TaskName "Agente Controle de Acesso" -Action $acao -Trigger $gatilho `
    -Principal $conta -Settings $config -Force | Out-Null
Start-ScheduledTask -TaskName "Agente Controle de Acesso"

Write-Host ""
Write-Host "Pronto! O agente agora liga sozinho com o computador e já está rodando em segundo plano."
Write-Host "Para acompanhar o que ele faz, abra o ver_log.bat."
Write-Host ""
Get-ScheduledTask -TaskName "Agente Controle de Acesso" | Select-Object TaskName, State | Format-Table -AutoSize
