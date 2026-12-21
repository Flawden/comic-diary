function Get-CloudflareNumericCodes($Value) {
    $codes = @()
    foreach ($item in @($Value.errors) | Select-Object -First 10) {
        $number = 0
        if ([int]::TryParse([string]$item.code, [ref]$number) -and $number -ge 0) { $codes += $number }
    }
    return $codes
}

function Get-DnsMappingChecks($Record, $Hostname, $ExpectedContent) {
    $content = [string]$Record.content
    return [ordered]@{
        recordIdFormat = ([string]$Record.id -match '^[a-fA-F0-9]{32}$')
        hostnameExact = ($Record.name -eq $Hostname)
        typeCname = ($Record.type -eq 'CNAME')
        oldTunnelContentMatches = ($content.TrimEnd('.') -eq $ExpectedContent.TrimEnd('.'))
        proxiedTrue = ($Record.proxied -is [bool] -and $Record.proxied)
        ttlAuto = ($null -ne $Record.ttl -and [string]$Record.ttl -eq '1')
    }
}

function Write-DnsSafeDiagnostic($Diagnostic) {
    # Only caller-created allowlisted fields. No API messages, bodies, headers,
    # exception messages, record content, comments or token values are accepted.
    $safe = [ordered]@{}
    foreach ($key in @('phase','reason','httpStatus','cloudflareErrorCodes','transportStatus',
                       'exceptionType','apiSuccess','matchingRecordCount','mappingChecks','dnsWriteAttempted')) {
        if ($Diagnostic.Contains($key)) { $safe[$key] = $Diagnostic[$key] }
    }
    Write-Output ('DNS_EXPORT_DIAGNOSTIC ' + ($safe | ConvertTo-Json -Depth 6 -Compress))
}
