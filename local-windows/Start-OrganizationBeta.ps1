param([switch]$PrepareOnly,[switch]$Stop,[switch]$LocalSession,[ValidateRange(0,100000)][int]$PiRequestLimit=0,[ValidateRange(0,2147483647)][int]$TokenLimit=0,[ValidateRange(0,2147483647)][int]$RunSeconds=0)
$ErrorActionPreference='Stop'
$sourceRoot=Split-Path -Parent $PSScriptRoot
$installed='D:\ProgramData\OpenBot'
$betaRoot=Join-Path $sourceRoot '.openbot-build\organization'
$betaProfile=Join-Path $betaRoot 'test-profile'
$agentRoot=Join-Path $betaProfile 'home'
$env:OPENBOT_DEV_REGISTRY_DIR=Join-Path $betaRoot 'dev-registry'
$env:PSModulePath="$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
$env:OPENBOT_DEV_RENDERER_PORT='16431'
$env:OPENBOT_DEV_INSTANCE_ID='16431'
$env:OPENBOT_API_HOST='127.0.0.1'
$env:RAYON_NUM_THREADS='2'
$env:GOMAXPROCS='2'
$env:UV_THREADPOOL_SIZE='2'
$env:NODE_OPTIONS='--max-old-space-size=1536'
$env:OPENBOT_DEV_ORGANIZATION='1'
$gitCommand=Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$bashCommand=Get-Command bash.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if($gitCommand -and (!$bashCommand -or (Split-Path -Leaf (Split-Path -Parent $bashCommand.Source)) -in @('System32','Sysnative','WindowsApps'))){
 $gitBin=Join-Path (Split-Path -Parent (Split-Path -Parent $gitCommand.Source)) 'bin'
 if(Test-Path -LiteralPath (Join-Path $gitBin 'bash.exe') -PathType Leaf){$env:OPENBOT_PI_GIT_BIN=$gitBin}
}
$env:OPENBOT_BLUEPRINT_PI_REQUEST_LIMIT="$PiRequestLimit"
$env:OPENBOT_BLUEPRINT_TOKEN_LIMIT="$TokenLimit"
$env:OPENBOT_BLUEPRINT_SECONDS="$RunSeconds"
$env:OPENBOT_BOARD_PYTHON=(Get-Command python.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$env:OPENBOT_BOARD_WORKER=(Resolve-Path -LiteralPath (Join-Path $sourceRoot 'src\backend\agensh\board\worker.py')).Path
$env:OPENBOT_DEV_LOCAL_SESSION=if($LocalSession){'1'}else{'0'}
$env:OPENBOT_LOCAL_ROOT=$installed
$env:OPENBOT_LOCAL_DSH_HOME=Join-Path $betaProfile 'harness'
$env:DSH_HOME=Join-Path $agentRoot '.dsh'
$env:DSH_AGENTS_HOME=Join-Path $agentRoot '.agents'
$env:PI_CODING_AGENT_DIR=Join-Path $agentRoot '.pi\agent'
$env:XDG_CONFIG_HOME=Join-Path $agentRoot '.config'
$env:XDG_STATE_HOME=Join-Path $agentRoot '.local\state'
$env:XDG_DATA_HOME=Join-Path $agentRoot '.local\share'
$env:XDG_CACHE_HOME=Join-Path $agentRoot '.cache'
$env:OPENCODE_CONFIG_DIR=Join-Path $env:XDG_CONFIG_HOME 'opencode'
$env:OPENCODE_CONFIG=$null
$env:OPENCODE_CONFIG_CONTENT=$null
$env:PATH="$installed\cli\pi\bin;$installed\cli\opencode\bin;$env:PATH"
$runner=(Get-Command bun.exe -ErrorAction Stop).Source
Set-Location -LiteralPath $sourceRoot
if($Stop){
 & $runner run dev:stop
 exit $LASTEXITCODE
}
foreach($file in @('AGENTS.md','node.exe','dsh\node_modules\@deepseek-ai\dsh\lib\bin.js','cli\pi\bin\pi.exe','cli\opencode\bin\opencode.exe')){
 if(!(Test-Path -LiteralPath (Join-Path $installed $file) -PathType Leaf)){throw "Missing dependency $file"}
}
if(!(Test-Path -LiteralPath $env:OPENBOT_DEV_REGISTRY_DIR)){
 New-Item -Path $env:OPENBOT_DEV_REGISTRY_DIR -ItemType Directory -Force | Out-Null
 $security=Get-Acl -LiteralPath $env:OPENBOT_DEV_REGISTRY_DIR
 $security.SetAccessRuleProtection($true,$false)
 $owner=[Security.Principal.WindowsIdentity]::GetCurrent().User
 $security.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($owner,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
 Set-Acl -LiteralPath $env:OPENBOT_DEV_REGISTRY_DIR -AclObject $security
}
$extensions=Join-Path $env:PI_CODING_AGENT_DIR 'extensions'
$roaming=Join-Path $agentRoot 'AppData\Roaming'
$localData=Join-Path $agentRoot 'AppData\Local'
$encoding=[Text.UTF8Encoding]::new($false)
foreach($dir in @($betaProfile,$agentRoot,$env:DSH_HOME,$env:DSH_AGENTS_HOME,$env:OPENBOT_LOCAL_DSH_HOME,$env:PI_CODING_AGENT_DIR,$extensions,$env:OPENCODE_CONFIG_DIR,$roaming,$localData)){
 if(!(Test-Path -LiteralPath $dir)){New-Item -Path $dir -ItemType Directory -Force | Out-Null}
 if((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected redirect in test profile $dir"}
}
$extension=Join-Path $extensions 'openbot-context.ts'
$piSource=Join-Path $PSScriptRoot 'openbot-context.ts'
if(!(Test-Path -LiteralPath $extension)){
 Copy-Item -LiteralPath $piSource -Destination $extension
}
if((Get-FileHash -LiteralPath $extension).Hash -ne (Get-FileHash -LiteralPath $piSource).Hash){throw 'Unexpected Pi extension in test profile'}
$config=Join-Path $env:OPENCODE_CONFIG_DIR 'opencode.json'
$sharedFile=Join-Path $installed 'AGENTS.md'
if(!(Test-Path -LiteralPath $config)){
 [IO.File]::WriteAllText($config,(@{instructions=@($sharedFile)}|ConvertTo-Json),$encoding)
}
if(@((Get-Content -LiteralPath $config -Raw|ConvertFrom-Json).instructions) -notcontains $sharedFile){throw 'Unexpected OpenCode configuration in test profile'}
if($PrepareOnly){
 [pscustomobject]@{Root=$env:OPENBOT_LOCAL_ROOT;Settings=$betaProfile;Rules=$sharedFile}
 exit 0
}
$env:OPENBOT_BETA_HOME=$agentRoot
& $env:OPENBOT_BOARD_PYTHON -I -S -B -X utf8 -c "import sqlite3,sys;sys.path.insert(0,sys.argv[1]);import shared_lessons,verifier,unfold,gquery,channel_runtime" (Split-Path -Parent $env:OPENBOT_BOARD_WORKER)
if($LASTEXITCODE){throw 'Blueprint beta 7 needs Python with SQLite and the channel runtime.'}
& node.exe local-windows/organization-host.mjs
if($LASTEXITCODE){exit $LASTEXITCODE}
& $runner run dev --foreground
exit $LASTEXITCODE
