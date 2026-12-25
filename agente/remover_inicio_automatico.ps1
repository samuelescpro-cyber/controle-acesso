Stop-ScheduledTask -TaskName "Agente Controle de Acesso" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "Agente Controle de Acesso" -Confirm:$false -ErrorAction SilentlyContinue
Write-Host "Inicio automatico removido. O agente nao liga mais sozinho."
