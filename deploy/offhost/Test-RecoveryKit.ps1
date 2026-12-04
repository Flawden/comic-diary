param([Parameter(Mandatory=$true)][string]$KeePassExe)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'RecoveryKit-Core.ps1')
Initialize-RecoveryLibrary $KeePassExe
$temporary=Join-Path $env:TEMP ('ComicDiary recovery test '+[Guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $temporary)
try {
    $acl=New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true,$false)
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.SetOwner($sid)
    foreach($identity in @($sid,(New-Object Security.Principal.SecurityIdentifier('S-1-5-18')),(New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')))) {
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
    }
    Set-Acl -LiteralPath $temporary -AclObject $acl
    $master=New-RecoveryRandom
    $kit=Join-Path $temporary 'synthetic-only.kdbx'
    $facts=New-RecoveryDatabase $kit $master 'synthetic-client.apps.googleusercontent.com' 'SYNTHETIC_CLIENT_VALUE_NOT_OPERATIONAL'
    if ($facts.result -ne 'CREATED_DRAFT' -or -not (Test-RecoveryDatabase $kit $master)) { throw 'ROUNDTRIP_FAILED' }
    $rejected=$false
    try { [void](Test-RecoveryDatabase $kit (New-RecoveryRandom)) } catch {
        $rejected=$true
        $diagnostic=Get-OwnerConnectionFailure $_ 'READ_RECOVERY_KIT'
        if ($diagnostic -cne 'READ_RECOVERY_KIT:RECOVERY_PASSWORD_NOT_ACCEPTED') { throw 'WRONG_PASSWORD_DIAGNOSTIC_NOT_SANITIZED' }
    }
    if (-not $rejected) { throw 'WRONG_PASSWORD_ACCEPTED' }
    $rejected=$false
    try { [void](New-RecoveryDatabase $kit $master) } catch { $rejected=$true }
    if (-not $rejected) { throw 'EXISTING_FILE_OVERWRITTEN' }
    $raw=[Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($kit))
    if ($raw.Contains('SYNTHETIC_CLIENT_VALUE_NOT_OPERATIONAL') -or $raw.Contains($master) -or $raw.Contains('CryptPassword')) { throw 'PLAINTEXT_KIT_LEAK' }
    # Move ONLY the test KDBX to a second path. Reopen with just master password,
    # without DPAPI, original local config, OAuth token, cloud or VPS.
    $copy=Join-Path $temporary 'independent-path.kdbx'
    Copy-Item -LiteralPath $kit -Destination $copy
    Remove-Item -LiteralPath $kit
    if (-not (Test-RecoveryDatabase $copy $master)) { throw 'INDEPENDENT_REOPEN_FAILED' }
    $db=New-Object KeePassLib.PwDatabase
    $connection=New-Object KeePassLib.Serialization.IOConnectionInfo;$connection.Path=$copy
    try {
        $db.Open($connection,(New-RecoveryKey $master),$null)
        Add-RecoveryEntry $db '04 - Personal client' @{UserName='personal-fixture.apps.googleusercontent.com';Password='SYNTHETIC_PERSONAL_CLIENT_SECRET'}
        $db.Save($null)
    } finally { $db.Close() }
    $ownerMaterial=Read-OwnerRecoveryMaterial $copy $master
    if ($ownerMaterial.clientId -cne 'personal-fixture.apps.googleusercontent.com') { throw 'WRONG_CLIENT_ENTRY_SELECTED' }
    $proof=[PSCustomObject]@{status='CONNECTED_PREFLIGHT_ONLY';storageId=$ownerMaterial.storageId;oauthScope='https://www.googleapis.com/auth/drive.file';cloudFolderId='synthetic-folder';parentFolderId='synthetic-parent'}
    Update-OwnerRecoveryConnection $copy $master $ownerMaterial $proof
    $after=Read-OwnerRecoveryMaterial $copy $master
    foreach($name in @('cryptPassword','cryptSalt','configPassword','storageId','clientId','clientSecret')) {
        if ($ownerMaterial[$name] -cne $after[$name]) { throw 'RECOVERY_SECRET_CHANGED_DURING_UPDATE' }
    }
    try { throw 'SYNTHETIC_SECRET_MUST_NOT_BE_REPORTED' } catch {
        if ((Get-OwnerConnectionFailure $_ 'READ_RECOVERY_KIT') -cne 'READ_RECOVERY_KIT:LOCAL_CHECK_FAILED') { throw 'SECRET_EXCEPTION_EXPOSED' }
    }
    $ownerMaterial=$null;$after=$null
    Write-Output 'RECOVERY_KIT_TESTS=PASS; KDBX4, wrong password, no overwrite, independent reopen, separate Personal entry, metadata update preserves all secrets'
} finally {
    $master=$null;$raw=$null
    $target=[IO.Path]::GetFullPath($temporary)
    if ([IO.Path]::GetDirectoryName($target) -ine [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') -or [IO.Path]::GetFileName($target) -notmatch '^ComicDiary recovery test [a-f0-9]{32}$') { throw 'UNSAFE_TEST_CLEANUP' }
    Remove-Item -LiteralPath $target -Recurse -Force
}
