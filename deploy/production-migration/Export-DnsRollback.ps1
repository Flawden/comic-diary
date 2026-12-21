param([ValidateSet('dracoteka.com','www.dracoteka.com')][string]$Hostname='dracoteka.com',
[string]$ExpectedContent='6af8667b-ccfd-439f-b58e-c6946a11edb5.cfargotunnel.com')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'DnsRollback-Diagnostics.ps1')
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$zone = (Read-Host 'Zone ID for dracoteka.com (Overview / API)').Trim()
if ($zone -notmatch '^[a-fA-F0-9]{32}$') { throw 'Invalid Zone ID' }
$secret = Read-Host 'Temporary API token: DNS Read, only dracoteka.com (hidden)' -AsSecureString
$ptr = [IntPtr]::Zero
$headers = @{}
$diag = [ordered]@{phase='HTTP';reason='UNCONFIRMED';httpStatus=$null;cloudflareErrorCodes=@();transportStatus=$null;apiSuccess=$null;matchingRecordCount=$null;mappingChecks=$null;dnsWriteAttempted=$false}
try {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $headers.Authorization = 'Bearer ' + [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $uri = 'https://api.cloudflare.com/client/v4/zones/' + $zone + '/dns_records?name=' + $Hostname + '&per_page=100'
    $response = Invoke-WebRequest -UseBasicParsing -Method Get -Uri $uri -Headers $headers -TimeoutSec 30
    $diag.httpStatus = [int]$response.StatusCode
    $diag.phase = 'PARSE'
    $answer = $response.Content | ConvertFrom-Json
    $diag.phase = 'API'
    $diag.apiSuccess = ($answer.success -is [bool] -and $answer.success)
    $diag.cloudflareErrorCodes = @(Get-CloudflareNumericCodes $answer)
    if (-not $diag.apiSuccess) { $diag.reason='CLOUDFLARE_API_REJECTED';throw 'STOP' }
    $diag.phase = 'MAPPING'
    $rows = @($answer.result | Where-Object { $_.name -eq $Hostname })
    $diag.matchingRecordCount = $rows.Count
    if ($rows.Count -ne 1) { $diag.reason='EXPECTED_ONE_EXACT_HOSTNAME';throw 'STOP' }
    $r = $rows[0]
    $diag.mappingChecks = Get-DnsMappingChecks $r $Hostname $ExpectedContent
    if (@($diag.mappingChecks.Values | Where-Object { $_ -ne $true }).Count) { $diag.reason='OLD_MAPPING_MISMATCH';throw 'STOP' }
    $diag.phase = 'SAVE_CREATE_DIRECTORY'
    $root = Join-Path $env:LOCALAPPDATA 'DracotekaDeployNext\G4-DNS-Rollback'
    [void][IO.Directory]::CreateDirectory($root)
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
    $diag.phase = 'SAVE_PRIVATE_ACL'
    Set-Acl -LiteralPath $root -AclObject $acl
    $path = Join-Path $root (($Hostname + '-dns-') + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '.json')
    $value = @{capturedAt=[DateTime]::UtcNow.ToString('o'); zoneId=$zone; hostname=$Hostname; record=$r; source='Cloudflare GET only'; dnsChanged=$false}
    $diag.phase = 'SAVE_JSON'
    [IO.File]::WriteAllText($path, ($value | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    $diag.phase = 'SAVE_HASH'
    [IO.File]::WriteAllText(($path + '.sha256'), $hash, (New-Object Text.UTF8Encoding($false)))
    Write-Output 'DNS rollback record saved. Send only the file PATH; no API token.'
    Write-Output $path
    $diag.phase='COMPLETE';$diag.reason='PASS';Write-DnsSafeDiagnostic $diag
} catch {
    $failure = $_
    if ($diag.phase -eq 'HTTP') {
        $diag.reason='HTTP_OR_TRANSPORT_FAILURE'
        $webResponse=$failure.Exception.Response
        $body=$null
        if ($null -ne $webResponse) {
            try { $diag.httpStatus=[int]$webResponse.StatusCode } catch {}
            try {
                $reader=New-Object IO.StreamReader($webResponse.GetResponseStream())
                try { $body=$reader.ReadToEnd() } finally { $reader.Dispose() }
            } catch {}
        }
        if (-not $body) { $body=$failure.ErrorDetails.Message }
        if ($body -and $body.Length -le 1048576) {
            try { $value=$body | ConvertFrom-Json; $diag.cloudflareErrorCodes=@(Get-CloudflareNumericCodes $value) } catch {}
        }
        if ($null -ne $failure.Exception.Status) {
            $transport=[string]$failure.Exception.Status
            if ($transport -match '^[A-Za-z]+$') { $diag.transportStatus=$transport }
        }
    } elseif ($diag.reason -eq 'UNCONFIRMED') { $diag.reason='LOCAL_STAGE_FAILURE' }
    $kind=$failure.Exception.GetType().Name
    if ($kind -match '^[A-Za-z0-9]+$') { $diag.exceptionType=$kind }
    Write-DnsSafeDiagnostic $diag
    throw 'DNS export stopped. Share only the DNS_EXPORT_DIAGNOSTIC line; never the token or raw API response. No DNS write attempted.'
}
finally {
    $headers.Clear()
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $secret.Dispose()
}
