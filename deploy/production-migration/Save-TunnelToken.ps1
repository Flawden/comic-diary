$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'DracotekaDeployNext\G4-Cloudflare'
[void][IO.Directory]::CreateDirectory($root)
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object Security.AccessControl.DirectorySecurity
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$acl.AddAccessRule($rule)
Set-Acl -LiteralPath $root -AclObject $acl
$path = Join-Path $root 'production-tunnel-token.dpapi.xml'
if (Test-Path -LiteralPath $path) { throw 'Existing token preserved. Use a new protected filename after review.' }
$token = Read-Host 'Paste ONLY the new production Tunnel token (hidden)' -AsSecureString
try {
    if ($token.Length -lt 40) { throw 'Token is too short' }
    $token | Export-Clixml -LiteralPath $path
    Write-Output 'Saved with CurrentUser DPAPI. Send only this file PATH, never its contents.'
    Write-Output $path
} finally { $token.Dispose() }
