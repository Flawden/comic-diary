$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'ProductionPull-RetryPolicy.ps1')
$t=[DateTimeOffset]::Parse('2026-12-20T12:00:00Z');$slot='2026-12-20T04'
$state=@{status='FAIL';slot=$slot;retriesUsed=0;cycleStartedUtc=$t.ToString('o');retryNotBeforeUtc=$t.AddMinutes(15).ToString('o')}
$event=@{task='\DracotekaNext-Production-BackupPull';code=1;at=$t.ToString('o')}
function Assert($condition,$name){if(-not $condition){throw $name}}
Assert ((Resolve-ProductionPullAttempt $null $t $slot $null).action -eq 'INITIAL') 'INITIAL'
Assert ((Resolve-ProductionPullAttempt $state $t.AddMinutes(14) $slot $event).action -eq 'TOO_EARLY') 'EARLY'
for($n=1;$n -le 3;$n++){
 $d=Resolve-ProductionPullAttempt $state $t.AddMinutes(15*$n) $slot $event
 Assert ($d.action -eq 'RETRY' -and $d.retriesUsed -eq $n) 'COMMON_BUDGET'
 $state.retriesUsed=$d.retriesUsed;$state.retryNotBeforeUtc=$t.AddMinutes(15*($n+1)).ToString('o')
 # Round-trip persistence between native/event arrivals.
 $state=$state|ConvertTo-Json|ConvertFrom-Json
}
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $null).action -eq 'RETRY_LIMIT') 'NATIVE_CANNOT_EXCEED'
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $event).action -eq 'RETRY_LIMIT') 'EVENT_CANNOT_EXCEED'
$state.status='PASS'
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $null $true).action -eq 'INITIAL') 'NEW_LOGON_CATCHUP_AFTER_PASS'
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $event).action -eq 'STALE_EVENT') 'NO_POST_SUCCESS_RETRY'
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $null).action -eq 'ALREADY_SUCCESSFUL') 'NO_POST_SUCCESS_NATIVE'
$other=@{task='\ComicDiary-BackupPull';code=1;at=$t.ToString('o')}
Assert ((Resolve-ProductionPullAttempt $state $t $slot $other).action -eq 'IGNORE_EVENT') 'OTHER_TASK'
$success=@{task=$event.task;code=0;at=$t.ToString('o')}
Assert ((Resolve-ProductionPullAttempt $state $t $slot $success).action -eq 'IGNORE_EVENT') 'SUCCESS_EVENT'
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(12) '2026-12-20T16' $null).action -eq 'INITIAL') 'NEW_CALENDAR_CYCLE'
$state.status='FAIL';$state.cycleStartedUtc=$t.AddHours(1).ToString('o')
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $null $true).action -eq 'RETRY_LIMIT') 'LOGON_CANNOT_RESET_FAILED_BUDGET'
Assert ((Resolve-ProductionPullAttempt $state $t.AddHours(2) $slot $event).action -eq 'STALE_EVENT') 'OLD_EVENT_IN_NEW_CYCLE'
$day=[DateTime]::Today
Assert ((Get-ProductionPullSlot ([DateTimeOffset]($day.AddHours(3).AddMinutes(59)))) -eq ($day.AddDays(-1).ToString('yyyy-MM-dd')+'T16')) 'BEFORE_04'
Assert ((Get-ProductionPullSlot ([DateTimeOffset]($day.AddHours(4)))) -eq ($day.ToString('yyyy-MM-dd')+'T04')) 'AT_04'
Assert ((Get-ProductionPullSlot ([DateTimeOffset]($day.AddHours(15).AddMinutes(59)))) -eq ($day.ToString('yyyy-MM-dd')+'T04')) 'BEFORE_16'
Assert ((Get-ProductionPullSlot ([DateTimeOffset]($day.AddHours(16)))) -eq ($day.ToString('yyyy-MM-dd')+'T16')) 'AT_16'
Write-Output 'RETRY_POLICY_BOUNDARIES_PERSISTENCE_COMMON_LIMIT_PASS'
