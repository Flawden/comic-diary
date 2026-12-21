param([ValidateSet('INTERRUPTED','RETRY_LIMIT','OVERDUE','FLUSH')][string]$Event='FLUSH',[string]$RunId='')
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop';$plain=$null
$root=Join-Path $env:LOCALAPPDATA 'DracotekaBackupNext/production/launcher-alerts'
New-Item -ItemType Directory -Path $root -Force|Out-Null
function Save($p,$v){$tmp=$p+'.next';[IO.File]::WriteAllText($tmp,($v|ConvertTo-Json -Depth 5),(New-Object Text.UTF8Encoding($false)));Move-Item -LiteralPath $tmp -Destination $p -Force}
try{
 if($Event -ne 'FLUSH'){
  if($RunId -notmatch '^[a-f0-9]{32}$'){throw 'INVALID_EVENT_ID'}
  $path=Join-Path $root ($Event+'-'+$RunId+'.json')
  if(-not (Test-Path $path)){Save $path @{event=$Event;runId=$RunId;at=[DateTimeOffset]::UtcNow.ToString('o');delivered=$false;attempts=0}}
 }
 $pending=@(Get-ChildItem -LiteralPath $root -Filter '*.json' -File | Where-Object { -not ((Get-Content $_.FullName -Raw|ConvertFrom-Json).delivered) })
 if($pending.Count -eq 0){exit 0}
 Add-Type -AssemblyName System.Security
 $blob=[IO.File]::ReadAllBytes((Join-Path $env:LOCALAPPDATA 'DracotekaBackupNext/telegram.dpapi'))
 $plain=[Security.Cryptography.ProtectedData]::Unprotect($blob,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 $cfg=[Text.Encoding]::UTF8.GetString($plain)|ConvertFrom-Json
 if($cfg.token -notmatch '^[0-9]{5,}:[A-Za-z0-9_-]{20,}$' -or [long]$cfg.chatId -le 0){throw 'INVALID_PRIVATE_CONFIG'}
 [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
 $failed=$false
 foreach($file in $pending){
  $v=Get-Content $file.FullName -Raw|ConvertFrom-Json;$v.attempts++
  try{
   $payload=@{chat_id=$cfg.chatId;text=('Dracoteka production PC — '+$v.event+"`nRun "+$v.runId+"`n"+$v.at);link_preview_options=@{is_disabled=$true}}|ConvertTo-Json -Compress
   $bytes=[Text.Encoding]::UTF8.GetBytes($payload)
   $r=[Net.HttpWebRequest]::Create('https://api.telegram.org/bot'+$cfg.token+'/sendMessage');$r.Method='POST';$r.Proxy=$null;$r.AllowAutoRedirect=$false;$r.Timeout=20000;$r.ReadWriteTimeout=20000;$r.ContentType='application/json';$r.ContentLength=$bytes.Length
   $s=$r.GetRequestStream();try{$s.Write($bytes,0,$bytes.Length)}finally{$s.Dispose()}
   $response=$r.GetResponse();try{$reader=New-Object IO.StreamReader($response.GetResponseStream());$answer=$reader.ReadToEnd()|ConvertFrom-Json;if($answer.ok -ne $true){throw 'REFUSED'}}finally{$response.Dispose()}
   $v.delivered=$true
  }catch{$failed=$true}
  Save $file.FullName $v
 }
 if($failed){Write-Output 'PRODUCTION_ALERT_PENDING';exit 1}
 Write-Output 'PRODUCTION_ALERT_DELIVERED';exit 0
}catch{Write-Output 'PRODUCTION_ALERT_PENDING_NO_SECRET_DETAILS';exit 1}
finally{if($plain){[Array]::Clear($plain,0,$plain.Length)};$cfg=$null}
