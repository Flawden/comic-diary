# Read/export only. This script never registers or enables a scheduled task.
$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'DracotekaBackupNext/production'
$path=Join-Path $root 'production-task.disabled.xml'
if(Test-Path -LiteralPath $path){throw 'EXISTING_TEMPLATE_PRESERVED'}
$raw=Export-ScheduledTask -TaskName 'DracotekaNext-Staging-BackupPull'
$raw=$raw.Replace('DracotekaNext-Staging-BackupPull','DracotekaNext-Production-BackupPull').Replace('Start-StagingPull.ps1','Start-ProductionPull.ps1').Replace('DracotekaBackupNext\staging','DracotekaBackupNext\production').Replace('DracotekaBackupNext/staging','DracotekaBackupNext/production')
[xml]$xml=$raw
$ns=New-Object Xml.XmlNamespaceManager($xml.NameTable);$ns.AddNamespace('t','http://schemas.microsoft.com/windows/2004/02/mit/task')
$enabled=$xml.SelectSingleNode('/t:Task/t:Settings/t:Enabled',$ns)
if(-not $enabled){
 $settings=$xml.SelectSingleNode('/t:Task/t:Settings',$ns)
 if(-not $settings){throw 'TASK_SETTINGS_REQUIRED'}
 $enabled=$xml.CreateElement('Enabled','http://schemas.microsoft.com/windows/2004/02/mit/task')
 [void]$settings.AppendChild($enabled)
}
$enabled.InnerText='false'
if($xml.OuterXml.Contains('DracotekaNext-Staging-BackupPull') -or $xml.OuterXml.Contains('Start-StagingPull.ps1')){throw 'STAGING_SCOPE_REMAINED'}
[IO.File]::WriteAllText($path,$xml.OuterXml,(New-Object Text.UTF8Encoding($false)))
Write-Output 'PRODUCTION_TASK_TEMPLATE_SAVED_DISABLED; no task registered or changed'
Write-Output $path
