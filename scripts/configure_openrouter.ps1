param([switch]$Replace)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
$taskDirectory=Join-Path $taskRoot '.work/openmaic-upgrade'
$taskFile=Join-Path $taskDirectory 'secrets.clixml'
New-Item -ItemType Directory -Force -Path $taskDirectory | Out-Null
if((Test-Path -LiteralPath $taskFile) -and !$Replace) { throw 'Configuration already exists. Use -Replace to replace the OpenRouter credentials while retaining local service tokens.' }
$taskPrimary=Read-Host 'OpenRouter primary key (input is hidden)' -AsSecureString
$taskBackup=Read-Host 'OpenRouter backup key (leave empty to use the primary key)' -AsSecureString
if($taskBackup.Length -eq 0) {$taskBackup=$taskPrimary}
function New-LocalToken { ConvertTo-SecureString -String ([Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))) -AsPlainText -Force }
$taskPrevious=if(Test-Path -LiteralPath $taskFile) {Import-Clixml -LiteralPath $taskFile} else {$null}
$taskConfig=[pscustomobject]@{Primary=$taskPrimary;Backup=$taskBackup;GatewayToken=$(if($taskPrevious){$taskPrevious.GatewayToken}else{New-LocalToken});CompilerToken=$(if($taskPrevious){$taskPrevious.CompilerToken}else{New-LocalToken})}
if($taskPrevious.PSObject.Properties.Name -contains 'PreviewPassword') {$taskConfig | Add-Member -NotePropertyName PreviewPassword -NotePropertyValue $taskPrevious.PreviewPassword}
$taskConfig | Export-Clixml -LiteralPath $taskFile
Write-Output 'Credentials were encrypted for this Windows account. Restart the private gateway to use the new keys.'
