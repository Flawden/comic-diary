param([string]$FailureRecordId='')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$base=Join-Path $env:LOCALAPPDATA 'DracotekaBackupNext/production'
$config=Join-Path $base 'config.json'
$client=Join-Path $base 'client/deploy/independent-recovery/Pull-Independent.ps1'
$alert=Join-Path $base 'client/deploy/independent-recovery/Send-PC-Alert.ps1'
$statePath=Join-Path $base 'launcher-state.json'
$history=Join-Path $base 'launcher-history.jsonl'
. (Join-Path $base 'ProductionPull-RetryPolicy.ps1')
$scopedAlert=Join-Path $base 'Send-ProductionPullEvent.ps1'
$exe=Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
$child=$null;$lock=$null;$runId=[Guid]::NewGuid().ToString('N');$exitCode=0;$state=$null
function Save-State($state){
 $temporary=$statePath+'.next'
 [IO.File]::WriteAllText($temporary,($state|ConvertTo-Json -Depth 6),(New-Object Text.UTF8Encoding($false)))
 Move-Item -LiteralPath $temporary -Destination $statePath -Force
}
function Event($name){
 [IO.File]::AppendAllText($history,((@{at=[DateTimeOffset]::UtcNow.ToString('o');runId=$runId;event=$name}|ConvertTo-Json -Compress)+[Environment]::NewLine),(New-Object Text.UTF8Encoding($false)))
}
function Notify-Failure {
 & $exe -NoProfile -NonInteractive -File $alert -ConfigPath $config -Event Failure | Out-Null
}
function Delivery-Overdue($lastSuccess,$now){
 return ($lastSuccess -and ($now-[DateTimeOffset]::Parse($lastSuccess)).TotalHours -gt 24)
}
function Scoped-Alert($name,$id){& $exe -NoProfile -NonInteractive -File $scopedAlert -Event $name -RunId $id | Out-Null}
function Clear-OwnedOrphan($old){
 if(-not $old -or $old.status -ne 'RUNNING'){return}
 $parent=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$old.launcherPid)
 if($parent -and $parent.CommandLine -and $parent.CommandLine.IndexOf((Join-Path $base 'Start-ProductionPull.ps1'),[StringComparison]::OrdinalIgnoreCase) -ge 0){throw 'PRIOR_LAUNCHER_STILL_ACTIVE'}
 $candidates=@(Get-CimInstance Win32_Process -Filter ('ParentProcessId='+[int]$old.launcherPid))
 if([int]$old.childPid -gt 0){$candidates+=@(Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$old.childPid))}
 foreach($p in @($candidates|Sort-Object ProcessId -Unique)){
  if($p.Name -eq 'powershell.exe' -and $p.CommandLine -and $p.CommandLine.IndexOf($client,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $p.CommandLine.IndexOf($config,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $p.CreationDate.ToUniversalTime() -ge ([DateTimeOffset]::Parse($old.startedUtc).UtcDateTime.AddSeconds(-1))){
   & taskkill.exe /PID $p.ProcessId /T /F | Out-Null
   if($LASTEXITCODE -ne 0 -and (Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue)){throw 'ORPHAN_NOT_STOPPED'}
   Event 'OWNED_ORPHAN_STOPPED'
  }
 }
 Event 'INTERRUPTED_PREVIOUS_RUN';Scoped-Alert 'INTERRUPTED' $old.runId
}
try{
 try{$lock=[IO.File]::Open((Join-Path $base 'launcher.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}catch [IO.IOException]{exit 0}
 $cfg=Get-Content -LiteralPath $config -Raw|ConvertFrom-Json
 if($cfg.kind -ne 'production' -or $cfg.sourceMode -ne 'authoritative' -or $cfg.host -ne '48.102.18.255'){throw 'PRODUCTION_PROFILE_REQUIRED'}
 $previous=$null;$lastSuccess=$null;$policy=$null
 if(Test-Path -LiteralPath $statePath){
  $previous=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
  $lastSuccess=$previous.lastSuccessUtc
  if($previous.PSObject.Properties.Name -contains 'version'){
   if($previous.version -ne 2 -or [int]$previous.retriesUsed -lt 0 -or [int]$previous.retriesUsed -gt 3){throw 'INVALID_RETRY_STATE'}
   $policy=$previous
  }
 }
 $failure=$null
 if($FailureRecordId -match '^[1-9][0-9]{0,17}$'){
  $e=Get-WinEvent -LogName Microsoft-Windows-TaskScheduler/Operational -FilterXPath ('*[System[EventRecordID='+$FailureRecordId+']]') -MaxEvents 1
  if($e.Id -ne 201 -or $e.ProviderName -ne 'Microsoft-Windows-TaskScheduler'){throw 'WRONG_FAILURE_EVENT'}
  $x=[xml]$e.ToXml();$data=@{};foreach($v in $x.Event.EventData.Data){$data[[string]$v.Name]=[string]$v.'#text'}
  $failure=@{task=$data['TaskName'];code=[uint32]$data['ResultCode'];at=$e.TimeCreated.ToUniversalTime().ToString('o')}
 }elseif($FailureRecordId -and $FailureRecordId -ne '$(FailureRecordId)'){throw 'INVALID_FAILURE_RECORD'}
 $now=[DateTimeOffset]::UtcNow
 $logon=Get-ProductionPullLogonSession
 $newLogon=($policy -and ($policy.PSObject.Properties.Name -notcontains 'logonSessionId' -or $policy.logonSessionId -ne $logon))
 $decision=Resolve-ProductionPullAttempt $policy $now (Get-ProductionPullSlot $now) $failure $newLogon
 if($decision.action -eq 'RETRY_LIMIT'){
  Event 'RETRY_LIMIT';Scoped-Alert 'RETRY_LIMIT' $previous.runId
  exit 0 # Successful guard exit breaks the event/native feedback chain.
 }
 if($decision.action -notin @('INITIAL','RETRY')){Event $decision.action;exit 0}
 $orphans=@()
 if($previous){
  if($previous.PSObject.Properties.Name -contains 'orphanCandidates'){$orphans+=@($previous.orphanCandidates)}
  if($previous.status -eq 'RUNNING'){$orphans+=@(@{status='RUNNING';runId=$previous.runId;launcherPid=$previous.launcherPid;childPid=$previous.childPid;startedUtc=$previous.startedUtc})}
 }
 $state=@{version=2;runId=$runId;status='RUNNING';startedUtc=$now.ToString('o');launcherPid=$PID;childPid=0;lastSuccessUtc=$lastSuccess;exitCode=$null;slot=$decision.slot;cycleStartedUtc=$decision.cycleStartedUtc;retriesUsed=$decision.retriesUsed;retryNotBeforeUtc=$now.AddMinutes(15).ToString('o');failureRecordId=$FailureRecordId;orphanCandidates=$orphans;logonSessionId=$logon}
 Save-State $state;Event 'START'
 foreach($candidate in $orphans){Clear-OwnedOrphan $candidate}
 $state.orphanCandidates=@();Save-State $state
 & $exe -NoProfile -NonInteractive -File $scopedAlert -Event FLUSH | Out-Null
 if(Delivery-Overdue $lastSuccess $now){Event 'PC_DELIVERY_OVERDUE';Scoped-Alert 'OVERDUE' $runId}
 $i=New-Object Diagnostics.ProcessStartInfo
 $i.FileName=$exe;$i.Arguments='-NoProfile -NonInteractive -File "'+$client+'" -ConfigPath "'+$config+'"'
 $i.WorkingDirectory=$base;$i.UseShellExecute=$false;$i.CreateNoWindow=$true
 $i.RedirectStandardInput=$true;$i.RedirectStandardOutput=$true;$i.RedirectStandardError=$true
 $child=New-Object Diagnostics.Process;$child.StartInfo=$i
 [void]$child.Start();$child.StandardInput.Close()
 $state.childPid=$child.Id;Save-State $state
 $stdout=$child.StandardOutput.ReadToEndAsync();$stderr=$child.StandardError.ReadToEndAsync()
 if(-not $child.WaitForExit(25*60*1000)){
  & taskkill.exe /PID $child.Id /T /F | Out-Null
  throw 'CLIENT_TIME_LIMIT'
 }
 $out=$stdout.GetAwaiter().GetResult();$err=$stderr.GetAwaiter().GetResult()
 [IO.File]::WriteAllText((Join-Path $base ('launcher-'+$runId+'.stdout.log')),$out,(New-Object Text.UTF8Encoding($false)))
 [IO.File]::WriteAllText((Join-Path $base ('launcher-'+$runId+'.stderr.log')),$err,(New-Object Text.UTF8Encoding($false)))
 if($child.ExitCode -ne 0){throw 'CLIENT_NONZERO_EXIT'}
 $state.status='PASS';$state.exitCode=0;$state.completedUtc=[DateTimeOffset]::UtcNow.ToString('o');$state.lastSuccessUtc=$state.completedUtc
 Save-State $state;Event 'PASS';$exitCode=0
}catch{
 Event 'FAIL';Notify-Failure
 if($state){
  $state.status='FAIL';$state.exitCode=1;$state.retryNotBeforeUtc=[DateTimeOffset]::UtcNow.AddMinutes(15).ToString('o');Save-State $state
  $exitCode=1
 }
 # Before an attempt is durably reserved, fail closed with exit0: no infinite event loop.
}finally{if($child){$child.Dispose()};if($lock){$lock.Dispose()}}
exit $exitCode
