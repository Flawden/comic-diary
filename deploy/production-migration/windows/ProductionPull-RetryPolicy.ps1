Set-StrictMode -Version Latest
function Get-ProductionPullSlot([DateTimeOffset]$now){
 $local=$now.ToLocalTime()
 if($local.Hour -ge 16){return $local.ToString('yyyy-MM-dd')+'T16'}
 if($local.Hour -ge 4){return $local.ToString('yyyy-MM-dd')+'T04'}
 return $local.AddDays(-1).ToString('yyyy-MM-dd')+'T16'
}
function Get-ProductionPullLogonSession {
 $sid=(& (Join-Path $env:WINDIR 'System32/whoami.exe') /logonid).Trim()
 if($LASTEXITCODE -ne 0 -or $sid -notmatch '^S-1-5-5-[0-9]+-[0-9]+$'){throw 'LOGON_SESSION_UNAVAILABLE'}
 return $sid
}
function Resolve-ProductionPullAttempt($state,[DateTimeOffset]$now,[string]$slot,$failure,[bool]$newLogon=$false){
 if($failure){
  if($failure.task -ne '\DracotekaNext-Production-BackupPull' -or [uint32]$failure.code -eq 0){return @{action='IGNORE_EVENT'}}
  if(-not $state -or $state.status -eq 'PASS' -or [DateTimeOffset]::Parse($failure.at) -lt [DateTimeOffset]::Parse($state.cycleStartedUtc)){return @{action='STALE_EVENT'}}
 }
 if(-not $failure -and (-not $state -or $state.slot -ne $slot -or ($state.status -eq 'PASS' -and $newLogon))){
  return @{action='INITIAL';retriesUsed=0;slot=$slot;cycleStartedUtc=$now.ToString('o')}
 }
 if(-not $state -or $state.status -eq 'PASS'){return @{action='ALREADY_SUCCESSFUL'}}
 if([int]$state.retriesUsed -ge 3){return @{action='RETRY_LIMIT'}}
 if($now -lt [DateTimeOffset]::Parse($state.retryNotBeforeUtc)){return @{action='TOO_EARLY'}}
 return @{action='RETRY';retriesUsed=([int]$state.retriesUsed+1);slot=$state.slot;cycleStartedUtc=$state.cycleStartedUtc}
}
