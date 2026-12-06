$ErrorActionPreference = 'Stop'
$demoCheckout = Split-Path -Parent $PSScriptRoot
$baselineCheckout = Join-Path $env:USERPROFILE '.codex\worktrees\reader-chapter-baseline\comic-diary'
$demoEvidence = Join-Path $demoCheckout '.qa\reader-chapters'
if (-not (Test-Path -LiteralPath (Join-Path $demoEvidence 'demo.json'))) { throw 'Local demo is not initialized. This launcher never seeds or migrates databases.' }
if ((git -C $baselineCheckout rev-parse HEAD).Trim() -ne '302d17ac6979534415300dd91072c80f7f397775') { throw 'Baseline checkpoint does not match PR70.' }
$dockerPipe = (docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}').Trim()
if ($LASTEXITCODE -ne 0 -or -not $dockerPipe.StartsWith('npipe:')) { throw 'Only the local Docker Desktop named pipe is allowed.' }
docker --context desktop-linux info --format '{{.OSType}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Start Docker Desktop first, then run this launcher again.' }
$demoContainer = docker --context desktop-linux inspect dracoteka-reader-chapters-db | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $demoContainer[0].Config.Env -notcontains 'POSTGRES_DB=reader_chapters' -or $demoContainer[0].Config.Env -notcontains 'POSTGRES_USER=reader_chapters') { throw 'Unexpected container identity.' }
$binding = $demoContainer[0].HostConfig.PortBindings.'5432/tcp'[0]
if ($binding.HostIp -ne '127.0.0.1' -or $binding.HostPort -ne '55770') { throw 'Unexpected database port binding.' }
foreach ($demoPort in @(3130,3131)) {
    if (Get-NetTCPConnection -LocalPort $demoPort -State Listen -ErrorAction SilentlyContinue) { throw "Port $demoPort is already in use; no processes were stopped." }
}
docker --context desktop-linux start dracoteka-reader-chapters-db | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not start the disposable local database.' }
$env:DATABASE_URL = 'postgresql://reader_chapters:reader_chapters_disposable@127.0.0.1:55770/reader_chapters'
$env:READER_STORAGE = 'local-test-db'
$env:MEDIA_ROOT = Join-Path $demoEvidence 'media'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NODE_ENV = 'development'
$nodeExecutable = (Get-Command node.exe).Source
foreach ($demoApp in @(@{Path=$baselineCheckout;Port=3130;Flag='false'},@{Path=$demoCheckout;Port=3131;Flag='true'})) {
    if (-not (Test-Path -LiteralPath (Join-Path $demoApp.Path 'node_modules\next\dist\bin\next'))) { throw 'Dependencies are missing. No automatic installation performed.' }
    $env:READER_MVP_ENABLED = $demoApp.Flag
    Start-Process -FilePath $nodeExecutable -ArgumentList @('node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port',"$($demoApp.Port)") -WorkingDirectory $demoApp.Path -WindowStyle Hidden -RedirectStandardOutput (Join-Path $demoEvidence "app-$($demoApp.Port).log") -RedirectStandardError (Join-Path $demoEvidence "app-$($demoApp.Port)-error.log") | Out-Null
}
Write-Output 'Local demo started: http://127.0.0.1:3131 ; baseline/external demo source: http://127.0.0.1:3130'
Write-Output 'Credentials are only in the ignored .qa/reader-chapters/LOCAL_ACCESS.txt. No VPS, migrations, scheduled tasks or Firewall rules were changed.'
