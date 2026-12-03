Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'

function Assert-RecoveryLocalFile {
    param([string]$Path)
    $item=Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer) { throw 'RECOVERY_FILE_REQUIRED' }
    $cursor=$item
    while ($null -ne $cursor) {
        if ($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'LINKED_RECOVERY_PATH' }
        if ($cursor -is [IO.FileInfo]) { $cursor=$cursor.Directory } else { $cursor=$cursor.Parent }
    }
    return $item.FullName
}

function Initialize-RecoveryLibrary {
    param([string]$KeePassExe)
    $path=Assert-RecoveryLocalFile $KeePassExe
    # KeePass 2.62 portable package verified against keepass.info/integrity.html.
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne 'AFB89B74AE1B8519F483D600095F4DF8D86628178AF6ACDC5F2B23888C89C3F3') {
        throw 'UNREVIEWED_KEEPASS_BINARY'
    }
    $signature=Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike '*Dominik Reichl*') {
        throw 'KEEPASS_SIGNATURE_NOT_VALID'
    }
    [void][Reflection.Assembly]::LoadFile($path)
}

function New-RecoveryRandom {
    $bytes=New-Object byte[] 32
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes); return [Convert]::ToBase64String($bytes) }
    finally { [Array]::Clear($bytes,0,$bytes.Length);$rng.Dispose() }
}

function New-RecoveryKey {
    param([string]$MasterPassword)
    if ($MasterPassword.Length -lt 20) { throw 'RECOVERY_MASTER_PASSWORD_TOO_SHORT' }
    $key=New-Object KeePassLib.Keys.CompositeKey
    $key.AddUserKey((New-Object KeePassLib.Keys.KcpPassword($MasterPassword)))
    return $key
}

function Add-RecoveryEntry {
    param($Database,[string]$Title,[hashtable]$Fields)
    $entry=New-Object KeePassLib.PwEntry($true,$true)
    $entry.AutoType.Enabled=$false
    $entry.Strings.Set('Title',(New-Object KeePassLib.Security.ProtectedString($false,$Title)))
    foreach ($name in $Fields.Keys) {
        # All values (including config and instructions) are protected in memory
        # and encrypted inside KDBX. Nothing is printed or placed on clipboard.
        $entry.Strings.Set($name,(New-Object KeePassLib.Security.ProtectedString($true,[string]$Fields[$name])))
    }
    $Database.RootGroup.AddEntry($entry,$true)
}

function Get-RecoveryInstructions {
    return @'
INFRA-OFFSITE-01 — independent recovery. No DPAPI/source PC/VPS required.
1. Keep this KDBX in an independently accessible location and remember its master password.
2. On a clean trusted computer obtain verified KeePass 2.62 (or reviewed compatible newer), Python 3.13 and rclone 1.76.0 (or reviewed compatible newer).
3. Open this KDBX. Use the same OWN Google Desktop OAuth client/project and drive.file scope. A different client/project may lose access to drive.file objects. Do not silently use full drive scope. Google passwords/2FA are entered only in Google's browser flow.
4. Configure drive remote using the OAuthClientId/OAuthClientSecret fields. Authorize the same account again to get a NEW token; the old token and old DPAPI are unnecessary. Verify fresh token refresh and access to CloudFolderId. Stop if unavailable.
5. Configure crypt remote over the saved RepositoryRelativePath (or use saved folder ID with a reviewed adjusted base). Set filename_encryption=standard and directory_name_encryption=true. Enter CryptPassword and CryptSalt from this KDBX. rclone's obscure encoding is reversible; never save an unencrypted config to disk.
6. Encrypt the NEW rclone configuration using ConfigPassword from this KDBX (or a new local config password). Keep the decrypted config only in process memory; use hidden local UI/password input. No chat, logs, CLI secret arguments or plaintext exports.
7. Fetch the final encrypted manifest first, compare its canonical SHA-256 with independent evidence, then decrypt/download each content-addressed object and verify all seven file sizes and SHA-256 values. Restore to a new private directory only.
8. Restore database.dump into ISOLATED PostgreSQL 17 with --exit-on-error; verify media archive paths before extracting, media hashes, database references and app version. No production network, volumes or ports. Do not run recovered production mail/outbox/app.
9. Record sanitized counts/checksums only, never actual user content. The separate public OFFSITE_RUNBOOK_RU.md has details.
This kit contains no Google refresh/access token and no production secrets. DRAFT is NOT approval to upload. Before uploads finalize OAuth client and cloud folder identifiers and verify this KDBX on another computer WITHOUT old DPAPI/config or VPS.
'@
}

function New-RecoveryDatabase {
    param([string]$Path,[string]$MasterPassword,[string]$OAuthClientId='',
          [string]$OAuthClientSecret='',[string]$StorageId='')
    $full=[IO.Path]::GetFullPath($Path)
    if ([IO.Path]::GetExtension($full) -ine '.kdbx' -or (Test-Path -LiteralPath $full)) {
        throw 'NEW_KDBX_PATH_REQUIRED'
    }
    $parent=Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($full)) -Force
    $cursor=$parent
    while ($null -ne $cursor) {
        if ($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'LINKED_RECOVERY_DESTINATION' }
        $cursor=$cursor.Parent
    }
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $allowed=@($sid.Value,'S-1-5-18','S-1-5-32-544')
    $acl=Get-Acl -LiteralPath $parent.FullName
    foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
        if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $allowed) {
            throw 'PRIVATE_RECOVERY_DIRECTORY_REQUIRED'
        }
    }
    if ($StorageId -eq '') {
        $random=New-Object byte[] 8
        $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($random);$StorageId='gdrive-'+([BitConverter]::ToString($random).Replace('-','').ToLowerInvariant()) }
        finally { [Array]::Clear($random,0,$random.Length);$rng.Dispose() }
    }
    if ($StorageId -notmatch '^gdrive-[a-f0-9]{16}$') { throw 'INVALID_RECOVERY_STORAGE_ID' }
    if ($OAuthClientId -and $OAuthClientId -notmatch '^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$') { throw 'INVALID_OWN_OAUTH_CLIENT_ID' }
    $database=New-Object KeePassLib.PwDatabase
    $connection=New-Object KeePassLib.Serialization.IOConnectionInfo
    $connection.Path=$full
    try {
        $database.New($connection,(New-RecoveryKey $MasterPassword))
        # KDBX4, Argon2id defaults from the reviewed KeePass implementation.
        $argon=New-Object KeePassLib.Cryptography.KeyDerivation.Argon2Kdf([KeePassLib.Cryptography.KeyDerivation.Argon2Type]::ID)
        $database.KdfParameters=$argon.GetDefaultParameters()
        Add-RecoveryEntry $database '01 — crypt secrets' @{
            CryptPassword=(New-RecoveryRandom);CryptSalt=(New-RecoveryRandom)
            ConfigPassword=(New-RecoveryRandom);FileEncryption='rclone crypt standard'
            FilenameEncryption='standard';DirectoryNameEncryption='true'
        }
        Add-RecoveryEntry $database '02 — Google and configuration' @{
            OAuthClientId=$OAuthClientId;OAuthClientSecret=$OAuthClientSecret
            OAuthClientType='OWN Desktop client; preserve same project/client for drive.file'
            OAuthScope='https://www.googleapis.com/auth/drive.file';CloudAccount='OWNER_TO_CHOOSE'
            CloudFolderId='NOT_CREATED_YET';ParentFolderId='NOT_CREATED_YET'
            RepositoryRelativePath=('Dracoteka-Offsite/'+$StorageId);StorageId=$StorageId
            DriveRemote='dracoteka-drive:';CryptRemote='dracoteka-crypt:'
            KitState='DRAFT_REQUIRES_OAUTH_AND_FOLDER_IDENTIFIERS';TokenIncluded='NO'
        }
        Add-RecoveryEntry $database '03 — clean computer recovery' @{
            Notes=(Get-RecoveryInstructions);KeePassVersion='2.62';PythonVersion='3.13';RcloneVersion='1.76.0'
            PostgreSQLVersion='17';Platform='Original Windows; recovery can use reviewed compatible Windows/Linux tools'
            ConfigRecipe="[dracoteka-drive]`ntype = drive`nscope = drive.file`nclient_id = FROM_PROTECTED_FIELD`nclient_secret = FROM_PROTECTED_FIELD`n# new OAuth token from owner interactive auth, not old config`n[dracoteka-crypt]`ntype = crypt`nremote = dracoteka-drive:Dracoteka-Offsite/$StorageId`nfilename_encryption = standard`ndirectory_name_encryption = true`n# password and password2 are rclone-obscured versions of protected CryptPassword/CryptSalt`n"
        }
        $database.Save($null)
    } finally { $database.Close();$MasterPassword=$null }
    # Return PUBLIC facts only. Never return the database, keys or entry fields.
    return @{result='CREATED_DRAFT';storageId=$StorageId;fileSha256=(Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash.ToLowerInvariant()}
}

function Test-RecoveryDatabase {
    param([string]$Path,[string]$MasterPassword)
    $full=Assert-RecoveryLocalFile $Path
    $database=New-Object KeePassLib.PwDatabase
    $connection=New-Object KeePassLib.Serialization.IOConnectionInfo
    $connection.Path=$full
    try {
        $database.Open($connection,(New-RecoveryKey $MasterPassword),$null)
        if ($database.RootGroup.Entries.UCount -ne 3) { throw 'UNEXPECTED_RECOVERY_CONTENTS' }
        foreach($field in @('CryptPassword','CryptSalt','ConfigPassword')) {
            $secret=$database.RootGroup.Entries.GetAt(0).Strings.Get($field)
            if ($null -eq $secret -or -not $secret.IsProtected -or $secret.ReadString().Length -lt 40) { throw 'RECOVERY_SECRET_MISSING' }
        }
        return $true
    } finally { $database.Close();$MasterPassword=$null }
}
