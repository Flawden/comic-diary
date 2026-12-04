Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'

function Assert-RecoveryLocalFile {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { throw 'RECOVERY_PATH_REQUIRED' }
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
        if ($database.RootGroup.Entries.UCount -lt 3 -or $database.RootGroup.Entries.UCount -gt 8) { throw 'UNEXPECTED_RECOVERY_CONTENTS' }
        $cryptEntries=@($database.RootGroup.Entries | Where-Object { $_.Strings.ReadSafe('Title') -match '^01\s' })
        if ($cryptEntries.Count -ne 1) { throw 'AMBIGUOUS_RECOVERY_SECRETS' }
        foreach($field in @('CryptPassword','CryptSalt','ConfigPassword')) {
            $secret=$cryptEntries[0].Strings.Get($field)
            if ($null -eq $secret -or -not $secret.IsProtected -or $secret.ReadString().Length -lt 40) { throw 'RECOVERY_SECRET_MISSING' }
        }
        return $true
    } finally { $database.Close();$MasterPassword=$null }
}

function Read-OwnerRecoveryMaterial {
    param([string]$Path,[string]$MasterPassword,[switch]$RequireFolderIds)
    # This function is called ONLY by the owner GUI. Its result must go directly
    # to the child anonymous stdin pipe, NEVER to a terminal/log/agent output.
    $full=Assert-RecoveryLocalFile $Path
    if (Test-Path -LiteralPath ($full+'.lock')) { throw 'CLOSE_KEEPASS_BEFORE_CONNECTING' }
    $db=New-Object KeePassLib.PwDatabase
    $connection=New-Object KeePassLib.Serialization.IOConnectionInfo;$connection.Path=$full
    try {
        $db.Open($connection,(New-RecoveryKey $MasterPassword),$null)
        $crypt=$null;$metadata=$null;$candidates=@()
        foreach($entry in $db.RootGroup.Entries) {
            if ($entry.Strings.ReadSafe('Title') -match '^01\s') { $crypt=$entry }
            if ($entry.Strings.ReadSafe('Title') -match '^02\s') { $metadata=$entry }
            if ($entry.Strings.ReadSafe('UserName').Trim() -match '^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$') { $candidates += $entry }
        }
        if ($null -eq $crypt -or $null -eq $metadata -or $candidates.Count -gt 1) { throw 'RECOVERY_FIELDS_AMBIGUOUS' }
        if ($RequireFolderIds) {
            foreach($name in @('CloudFolderId','ParentFolderId')) {
                $id=$metadata.Strings.ReadSafe($name)
                if ($id -eq 'NOT_CREATED_YET' -or $id -notmatch '^[A-Za-z0-9_-]{8,256}$') { throw 'RECOVERY_KIT_IDENTIFIERS_INCOMPLETE' }
            }
        }
        $clientId=$metadata.Strings.ReadSafe('OAuthClientId').Trim();$clientSecret=$metadata.Strings.ReadSafe('OAuthClientSecret').Trim()
        # Owner chose to store the Personal client as a separate fourth entry.
        # Prefer that explicit entry; do not silently reuse the old External ID.
        if ($candidates.Count -eq 1) { $clientId=$candidates[0].Strings.ReadSafe('UserName').Trim();$clientSecret=$candidates[0].Strings.ReadSafe('Password').Trim() }
        if ($clientId -notmatch '^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$' -or -not $clientSecret) { throw 'OWN_CLIENT_MISSING' }
        return @{clientId=$clientId;clientSecret=$clientSecret;cryptPassword=$crypt.Strings.ReadSafe('CryptPassword');
                 cryptSalt=$crypt.Strings.ReadSafe('CryptSalt');configPassword=$crypt.Strings.ReadSafe('ConfigPassword');storageId=$metadata.Strings.ReadSafe('StorageId')}
    } finally { $db.Close();$MasterPassword=$null }
}

function Get-OwnerConnectionFailure {
    param($Failure,[string]$Stage)
    $stages=@('LOCK_RECOVERY','READ_RECOVERY_KIT','PREPARE_PRIVATE_FOLDER','START_HELPER','OAUTH_PREFLIGHT','UPDATE_RECOVERY_KIT')
    if ($Stage -notin $stages) { $Stage='UNKNOWN_STAGE' }
    $allowed=@('CLOSE_KEEPASS_BEFORE_CONNECTING','CLOSE_KEEPASS_BEFORE_UPDATING','RECOVERY_FIELDS_AMBIGUOUS',
               'OWN_CLIENT_MISSING','RECOVERY_MASTER_PASSWORD_TOO_SHORT','RECOVERY_METADATA_MISSING',
               'UNVERIFIED_CONNECTION_METADATA','PREFLIGHT_FAILED','CONNECTION_PROCESS_NOT_STARTED','UNEXPECTED_CONNECTION_RESULT',
               'CLOUD_FOLDER_ID_CHANGED_STOP','CONNECTION_CLIENT_BINDING_MISMATCH','RECOVERY_KIT_IDENTIFIERS_INCOMPLETE',
               'RECOVERY_PATH_REQUIRED','RECOVERY_FILE_REQUIRED','LINKED_RECOVERY_PATH','RECOVERY_SOURCE_CHANGED')
    $base=$Failure.Exception.GetBaseException()
    $code='LOCAL_CHECK_FAILED'
    if ($base.GetType().Name -eq 'InvalidCompositeKeyException') { $code='RECOVERY_PASSWORD_NOT_ACCEPTED' }
    elseif ($base.Message -cin $allowed) { $code=$base.Message }
    else {
        $types=@{
            FileNotFoundException='RECOVERY_FILE_NOT_FOUND';DirectoryNotFoundException='RECOVERY_DIRECTORY_NOT_FOUND'
            ItemNotFoundException='RECOVERY_FILE_NOT_FOUND';UnauthorizedAccessException='LOCAL_ACCESS_DENIED'
            IOException='LOCAL_FILE_IO_FAILED';FileCorruptedException='RECOVERY_DATABASE_DAMAGED'
            InvalidDataException='RECOVERY_DATA_INVALID';PropertyNotFoundException='LOCAL_PROPERTY_UNAVAILABLE'
            ParameterBindingException='LOCAL_ARGUMENT_INVALID'
        }
        if ($types.ContainsKey($base.GetType().Name)) { $code=$types[$base.GetType().Name] }
    }
    # Never include exception text, paths, input values or SDK data.
    return ($Stage+':'+$code)
}

function Update-OwnerRecoveryConnection {
    param([string]$Path,[string]$MasterPassword,$Material,$Proof,[switch]$VerifyOnly)
    $full=Assert-RecoveryLocalFile $Path
    if (Test-Path -LiteralPath ($full+'.lock')) { throw 'CLOSE_KEEPASS_BEFORE_UPDATING' }
    if ($Proof.status -ne 'CONNECTED_PREFLIGHT_ONLY' -or $Proof.storageId -cne $Material.storageId -or
        $Proof.oauthScope -cne 'https://www.googleapis.com/auth/drive.file') { throw 'UNVERIFIED_CONNECTION_METADATA' }
    $db=New-Object KeePassLib.PwDatabase
    $connection=New-Object KeePassLib.Serialization.IOConnectionInfo;$connection.Path=$full
    try {
        $db.Open($connection,(New-RecoveryKey $MasterPassword),$null)
        $metadata=$null
        foreach($entry in $db.RootGroup.Entries) { if($entry.Strings.ReadSafe('Title') -match '^02\s'){$metadata=$entry} }
        if ($null -eq $metadata) { throw 'RECOVERY_METADATA_MISSING' }
        foreach($name in @('CloudFolderId','ParentFolderId')) {
            $old=$metadata.Strings.ReadSafe($name)
            $current=if($name -eq 'CloudFolderId'){$Proof.cloudFolderId}else{$Proof.parentFolderId}
            if ($current -notmatch '^[A-Za-z0-9_-]{8,256}$' -or
                ($old -notin @('','NOT_CREATED_YET') -and $old -cne $current)) { throw 'CLOUD_FOLDER_ID_CHANGED_STOP' }
        }
        $sha=[Security.Cryptography.SHA256]::Create()
        try { $clientHash=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Material.clientId)))).Replace('-','').ToLowerInvariant() }
        finally { $sha.Dispose() }
        if ($Proof.ownClientSha256 -cne $clientHash) { throw 'CONNECTION_CLIENT_BINDING_MISMATCH' }
        if ($VerifyOnly) { return }
        $metadata.CreateBackup($db)
        $fields=@{OAuthClientId=$Material.clientId;OAuthClientSecret=$Material.clientSecret;
                  OAuthClientType='OWN Personal Desktop client; bound to creator account';
                  CloudFolderId=$Proof.cloudFolderId;ParentFolderId=$Proof.parentFolderId;
                  KitState='CONNECTED_PENDING_INDEPENDENT_COPY_AND_REAUTH_DRILL';
                  TokenIncluded='NO';CloudAccount='Creator Google account of Personal OAuth client';
                  ConnectionTool='connect_owner.py; owner GUI; new config from this Kit, no old DPAPI required';
                  ConnectionDependency='PyNaCl 1.6.2 for rclone config SecretBox format; runtime rclone 1.76.0'}
        foreach($name in $fields.Keys) { $metadata.Strings.Set($name,(New-Object KeePassLib.Security.ProtectedString($true,[string]$fields[$name]))) }
        $db.Save($null)
    } finally { $db.Close();$MasterPassword=$null }
}
