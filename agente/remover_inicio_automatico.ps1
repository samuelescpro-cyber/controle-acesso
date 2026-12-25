# Pede permissão de administrador se ainda não tiver (funciona com espaço no caminho)
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Start-Process powershell -Verb RunAs -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-NoExit", "-File", "`"$PSCommandPath`"")
    exit
}
Stop-ScheduledTask -TaskName "Agente Controle de Acesso" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "Agente Controle de Acesso" -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Inicio automatico removido. O agente nao liga mais sozinho."
