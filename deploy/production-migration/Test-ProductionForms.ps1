$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'DnsRollback-Diagnostics.ps1')
$old='6af8667b-ccfd-439f-b58e-c6946a11edb5.cfargotunnel.com'
$r=@{id=('a'*32);name='dracoteka.com';type='CNAME';content=$old;proxied=$true;ttl=1}
if(@((Get-DnsMappingChecks $r 'dracoteka.com' $old).Values|Where-Object{$_ -ne $true}).Count){throw 'VALID_APEX_REJECTED'}
$r.name='www.dracoteka.com';$r.content='dracoteka.com'
if(@((Get-DnsMappingChecks $r 'www.dracoteka.com' 'dracoteka.com').Values|Where-Object{$_ -ne $true}).Count){throw 'VALID_WWW_REJECTED'}
if((Get-DnsMappingChecks $r 'dracoteka.com' $old).hostnameExact){throw 'WRONG_HOST_ACCEPTED'}
if((Get-DnsMappingChecks $r 'www.dracoteka.com' $old).oldTunnelContentMatches){throw 'WRONG_MAPPING_ACCEPTED'}
Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1'|ForEach-Object{
 $tokens=$null;$errors=$null
 [void][Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$tokens,[ref]$errors)
 if($errors.Count){throw 'FORM_PARSE_FAILED'}
}
$s=Get-Content (Join-Path $PSScriptRoot 'Export-DnsRollback.ps1') -Raw
if($s -match '-Method\s+(Post|Put|Patch|Delete)' -or $s -notmatch '-Method Get'){throw 'READ_ONLY_DNS_REQUIRED'}
Write-Output 'PRODUCTION_FORMS_PARSE_MAPPING_READ_ONLY_PASS'
