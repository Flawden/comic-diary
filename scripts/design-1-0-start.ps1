$ErrorActionPreference = 'Stop'
$designCheckout = Split-Path -Parent $PSScriptRoot
$designQa = Join-Path $designCheckout '.qa\design'
if (-not (Test-Path -LiteralPath (Join-Path $designQa 'demo.json'))) {
    throw 'Design QA fixtures are not initialized. This launcher never installs, seeds or migrates.'
}
$designEndpoint = (docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}').Trim()
if ($LASTEXITCODE -ne 0 -or -not $designEndpoint.StartsWith('npipe:')) { throw 'Local Docker Desktop is required.' }
$designContainer = docker --context desktop-linux inspect dracoteka-design-reader-20261213 | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $designContainer[0].Config.Env -notcontains 'POSTGRES_DB=reader_integration' -or $designContainer[0].Config.Env -notcontains 'POSTGRES_USER=reader_design') {
    throw 'Unexpected disposable database identity.'
}
$designBinding = $designContainer[0].HostConfig.PortBindings.'5432/tcp'[0]
if ($designBinding.HostIp -ne '127.0.0.1' -or $designBinding.HostPort -ne '55618') { throw 'Unexpected database binding.' }
if (Get-NetTCPConnection -LocalPort 3143 -State Listen -ErrorAction SilentlyContinue) { throw 'Port 3143 is already in use. No process was stopped.' }
docker --context desktop-linux start dracoteka-design-reader-20261213 | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Start Docker Desktop first; check the local port binding.' }
$env:DATABASE_URL = 'postgresql://reader_design:reader_design_disposable@127.0.0.1:55618/reader_integration'
$env:READER_MVP_ENABLED = 'true'
$env:READER_STORAGE = 'local-test-db'
$env:MEDIA_ROOT = Join-Path $designQa 'media'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NODE_ENV = 'development'
Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @('node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','3143') -WorkingDirectory $designCheckout -WindowStyle Hidden -RedirectStandardOutput (Join-Path $designQa 'app.log') -RedirectStandardError (Join-Path $designQa 'app-error.log') | Out-Null
Write-Output 'Local design preview: http://127.0.0.1:3143 ; access details: .qa/design/LOCAL_ACCESS.txt'
