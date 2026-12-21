$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'DnsRollback-PrivatePath.ps1')
$actualRoot=Join-Path $env:LOCALAPPDATA 'DracotekaDeployNext/G4-DNS-Rollback'
if(-not (Test-DnsRollbackPrivateDirectory $actualRoot)){throw 'EXISTING_ROOT_MUST_ALREADY_BE_PRIVATE'}
$before=(Get-Acl -LiteralPath $actualRoot).Sddl
$root=Join-Path $actualRoot ('acl-test-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
Initialize-DnsRollbackPrivateDirectory $root
if(-not(Test-DnsRollbackPrivateDirectory $root)){throw 'CREATE_PRIVATE_FAILED'}
$sddl=(Get-Acl -LiteralPath $root).Sddl
Initialize-DnsRollbackPrivateDirectory $root
if((Get-Acl -LiteralPath $root).Sddl -ne $sddl){throw 'IDEMPOTENT_ACL_CHANGED'}
$sample=Join-Path $root 'synthetic.json';[IO.File]::WriteAllText($sample,'{"synthetic":true}')
$hash=(Get-FileHash $sample -Algorithm SHA256).Hash
Initialize-DnsRollbackPrivateDirectory $root
if((Get-FileHash $sample -Algorithm SHA256).Hash -ne $hash){throw 'EXISTING_FILE_CHANGED'}
$unsafe=Join-Path $root 'inherited';[void][IO.Directory]::CreateDirectory($unsafe)
if(Test-DnsRollbackPrivateDirectory $unsafe){throw 'INHERITED_ACL_ACCEPTED'}
Initialize-DnsRollbackPrivateDirectory $unsafe
if(-not(Test-DnsRollbackPrivateDirectory $unsafe)){throw 'DACL_ONLY_HARDENING_FAILED'}
$fileRejected=$false;try{Initialize-DnsRollbackPrivateDirectory $sample}catch{$fileRejected=$true}
if(-not $fileRejected){throw 'FILE_PATH_ACCEPTED'}
if((Get-Acl -LiteralPath $actualRoot).Sddl -ne $before){throw 'ACTUAL_ROOT_ACL_CHANGED'}
Write-Output 'ACL_OWNER_ONLY_DACL_IDEMPOTENCE_PRESERVATION_PASS; no DNS calls; no privilege changes'
