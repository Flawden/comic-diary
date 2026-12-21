function Test-DnsRollbackPrivateDirectory([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'PRIVATE_DIRECTORY_REQUIRED_NO_REPARSE'
    }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = Get-Acl -LiteralPath $Path -ErrorAction Stop
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) {
        throw 'PRIVATE_DIRECTORY_OWNER_MISMATCH'
    }
    $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
    return ($acl.AreAccessRulesProtected -and $rules.Count -eq 1 -and
        $rules[0].IdentityReference.Value -eq $sid.Value -and
        $rules[0].AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow -and
        $rules[0].FileSystemRights -eq [Security.AccessControl.FileSystemRights]::FullControl -and
        $rules[0].InheritanceFlags -eq ([Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit') -and
        $rules[0].PropagationFlags -eq [Security.AccessControl.PropagationFlags]::None -and
        -not $rules[0].IsInherited)
}

function Initialize-DnsRollbackPrivateDirectory([string]$Path) {
    [void][IO.Directory]::CreateDirectory($Path)
    # Already-private directories need no security descriptor write at all.
    if (Test-DnsRollbackPrivateDirectory $Path) { return }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $accessOnly = New-Object Security.AccessControl.DirectorySecurity
    $accessOnly.SetAccessRuleProtection($true, $false)
    $accessOnly.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule(
        $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
    # Persist only the DACL. Do not mark Owner/Group/SACL as modified or invoke
    # Set-Acl's full-descriptor path (which can demand SeSecurityPrivilege).
    $directory = New-Object IO.DirectoryInfo($Path)
    $directory.SetAccessControl($accessOnly)
    if (-not (Test-DnsRollbackPrivateDirectory $Path)) {
        throw 'PRIVATE_DIRECTORY_ACL_POSTCONDITION_FAILED'
    }
}
