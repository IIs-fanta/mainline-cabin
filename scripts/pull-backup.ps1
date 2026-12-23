# 把服务器上最新的备份拉到本机，避免备份只存在同一台机器上
#   powershell -File scripts\pull-backup.ps1 -Server root@你的服务器 -Port 22 -To D:\backups\cabin
param([Parameter(Mandatory)][string]$Server, [int]$Port = 22, [string]$To = "$env:USERPROFILE\cabin-backups", [int]$Keep = 60)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $To | Out-Null
$latest = (ssh -p $Port $Server "ls -1 /var/lib/mainline-cabin/backups/cabin-*.db | tail -n 1").Trim()
if (-not $latest) { throw 'No backup found on server' }
scp -P $Port "${Server}:$latest" $To
if ($LASTEXITCODE -ne 0) { throw 'Download failed' }
Get-ChildItem $To -Filter 'cabin-*.db' | Sort-Object Name -Descending | Select-Object -Skip $Keep | Remove-Item
Write-Host "Saved $(Join-Path $To (Split-Path $latest -Leaf))"
