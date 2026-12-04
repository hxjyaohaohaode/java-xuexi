param([switch]$GatewayOnly,[string]$EditorUsers='',[string]$JavaPath='',[string]$NetworkProxy='')
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
$taskRuntime=Join-Path $taskRoot '.work/openmaic-upgrade'
$taskSecrets=Import-Clixml -LiteralPath (Join-Path $taskRuntime 'secrets.clixml')
function Read-PrivateSecret([Security.SecureString]$Value) { return [Net.NetworkCredential]::new('', $Value).Password }
$env:TYPEFORGE_OPENROUTER_KEYS_JSON=ConvertTo-Json -Compress -InputObject @((Read-PrivateSecret $taskSecrets.Primary),(Read-PrivateSecret $taskSecrets.Backup))
$env:TYPEFORGE_GATEWAY_TOKEN=Read-PrivateSecret $taskSecrets.GatewayToken
if($NetworkProxy) { $env:TYPEFORGE_NETWORK_PROXY=$NetworkProxy }
$env:TYPEFORGE_GATEWAY_AUDIT=Join-Path $taskRuntime 'model-usage.jsonl'
$taskPython=(Get-Command python).Source
$taskGateway=$null
try { $taskHealth=Invoke-RestMethod -Uri 'http://127.0.0.1:8097/health' -TimeoutSec 2; if($taskHealth.freeOnly) { $taskGateway=Get-Process -Id ((Get-Content (Join-Path $taskRuntime 'gateway-process.json') -Raw | ConvertFrom-Json).gatewayPid) } } catch { }
if($null -eq $taskGateway) { $taskGateway=Start-Process -FilePath $taskPython -ArgumentList @('-u','scripts/openrouter_gateway.py') -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRuntime 'gateway.out.log') -RedirectStandardError (Join-Path $taskRuntime 'gateway.err.log') -PassThru }
Remove-Item Env:TYPEFORGE_OPENROUTER_KEYS_JSON
if($GatewayOnly) { @{gatewayPid=$taskGateway.Id} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskRuntime 'gateway-process.json'); exit }
$env:TYPEFORGE_COMPILER_TOKEN=Read-PrivateSecret $taskSecrets.CompilerToken
docker volume create typeforge-openmaic-jobs | Out-Null
$taskBroker=docker inspect --format '{{.State.Running}}' typeforge-openmaic-broker 2>$null
if($LASTEXITCODE -ne 0) { docker run -d --name typeforge-openmaic-broker --restart unless-stopped -p 127.0.0.1:8096:8091 --mount type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock --mount type=volume,src=typeforge-openmaic-jobs,dst=/jobs --read-only --tmpfs /tmp:rw,nosuid,nodev,size=64m -e TYPEFORGE_COMPILER_TOKEN -e TYPEFORGE_JOB_VOLUME=typeforge-openmaic-jobs -e TYPEFORGE_EXECUTION_ENABLED=true -e TYPEFORGE_COMPILER_IMAGE=typeforge-compiler:jdk17 typeforge-openmaic-broker:local | Out-Null }
elseif($taskBroker -ne 'true') { docker start typeforge-openmaic-broker | Out-Null }
if($LASTEXITCODE -ne 0) { throw 'Compiler broker could not start' }
Remove-Item Env:TYPEFORGE_COMPILER_TOKEN
$env:TYPEFORGE_TUTOR_PROVIDER_URL='http://127.0.0.1:8097/v1/chat/completions'
$env:TYPEFORGE_TUTOR_API_KEY=$env:TYPEFORGE_GATEWAY_TOKEN
$env:TYPEFORGE_TUTOR_MODEL='typeforge/free-teaching'
$env:TYPEFORGE_TUTOR_TIMEOUT_MILLIS='300000'
$env:TYPEFORGE_TUTOR_CONTEXT_WINDOW_TOKENS='65536'
$env:TYPEFORGE_COMPILER_WORKER_URL='http://127.0.0.1:8096/v1/compile'
$env:TYPEFORGE_COMPILER_WORKER_TOKEN=Read-PrivateSecret $taskSecrets.CompilerToken
$env:TYPEFORGE_COMPILER_ENABLED='true'
$env:TYPEFORGE_EXECUTION_ENABLED='true'
$env:TYPEFORGE_DB_URL='jdbc:h2:file:./.work/openmaic-upgrade/preview-db;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_ON_EXIT=FALSE;WRITE_DELAY=0;DEFAULT_NULL_ORDERING=HIGH'
$env:TYPEFORGE_EDITOR_USERS=$EditorUsers
$taskJava=if($JavaPath) { (Resolve-Path -LiteralPath $JavaPath).Path } elseif($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin/java.exe' } else { (Get-Command java.exe -ErrorAction Stop).Source }
if(-not (Test-Path -LiteralPath $taskJava -PathType Leaf)) { throw 'Java was not found; set JAVA_HOME or pass -JavaPath.' }
$taskPreviewJar=Join-Path $taskRuntime 'preview.jar'
Copy-Item -LiteralPath (Join-Path $taskRoot 'backend/target/typeforge-backend-0.6.0-SNAPSHOT.jar') -Destination $taskPreviewJar -Force
$taskBackend=Start-Process -FilePath $taskJava -ArgumentList @('-jar','.work/openmaic-upgrade/preview.jar','--spring.profiles.active=demo') -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRuntime 'backend.out.log') -RedirectStandardError (Join-Path $taskRuntime 'backend.err.log') -PassThru
@{gatewayPid=$taskGateway.Id;backendPid=$taskBackend.Id;url='http://127.0.0.1:8080'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskRuntime 'preview-processes.json')
Write-Output 'Local preview services launched. Verify health before opening the classroom.'
