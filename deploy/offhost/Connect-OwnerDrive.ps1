param([Parameter(Mandatory=$true)][string]$KeePassExe,
      [Parameter(Mandatory=$true)][string]$RcloneExe,
      [Parameter(Mandatory=$true)][string]$PythonExe,[switch]$VerifyFormOnly,[string]$ExistingConnectionRoot='',
      [switch]$RecoveryVerificationOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
try {
    . (Join-Path $PSScriptRoot 'RecoveryKit-Core.ps1')
    . (Join-Path $PSScriptRoot 'Pull-Core.ps1')
    Initialize-RecoveryLibrary $KeePassExe
    $RcloneExe=Assert-RecoveryLocalFile $RcloneExe
    $PythonExe=Assert-RecoveryLocalFile $PythonExe
    if ((Get-FileHash -LiteralPath $RcloneExe -Algorithm SHA256).Hash -cne 'ACD80683E23151E93BBE0D6FFA74D26E542EC510332F630BEECB9944F8D1A623') { throw 'UNREVIEWED_RCLONE' }
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $form=New-Object Windows.Forms.Form
    $form.Text='Dracoteka — подключение Google Drive'
    $form.ClientSize=New-Object Drawing.Size(720,440);$form.StartPosition='CenterScreen'
    $form.FormBorderStyle='FixedDialog';$form.MaximizeBox=$false
    $intro=New-Object Windows.Forms.Label;$intro.SetBounds(18,15,680,105)
    $intro.Text="Закрой KeePass после сохранения базы. Выбери существующий Recovery Kit.`r`nМастер-пароль введи только здесь. Секреты не показываются агенту.`r`nОткроется Google в обычном браузере: выбери аккаунт Personal-клиента.`r`nЗапрашиваем только drive.file. Проверяем refresh, квоту и приватность.`r`nЭто подключение: backup-файлы не читаются и не загружаются."
    $form.Controls.Add($intro)
    if ($ExistingConnectionRoot) {
        $form.Text='Dracoteka — продолжение проверки Google Drive'
        $intro.Text="Сохрани и закрой KeePass. Выбери существующий Recovery Kit.`r`nМастер-пароль введи только здесь, агент его не получает.`r`nПродолжаем уже выданное разрешение БЕЗ нового входа Google.`r`nПроверим совпадение клиента, crypt-ключей, refresh, квоту и приватность.`r`nЭто проверка: backup-файлы не читаются и не загружаются."
    }
    if ($RecoveryVerificationOnly) {
        if ($ExistingConnectionRoot) { throw 'INVALID_CONNECTION_ROOT' }
        $form.Text='Dracoteka — проверка восстановленного Recovery Kit'
        $intro.Text="Скачай ОБНОВЛЁННУЮ KDBX из Telegram в отдельную папку. Закрой KeePass.`r`nВыбери скачанную копию. Мастер-пароль введи только в этой форме.`r`nСоздаём чистый config: старый config и DPAPI НЕ используются.`r`nБудет новый Google-вход. Проверим доступ к тем же ID папок.`r`nЭто тест НА ТОМ ЖЕ ПК: облачные папки и backups не создаём."
    }
    $file=New-Object Windows.Forms.TextBox;$file.SetBounds(18,135,570,25);$form.Controls.Add($file)
    $browse=New-Object Windows.Forms.Button;$browse.Text='Выбрать KDBX';$browse.SetBounds(595,133,105,29);$form.Controls.Add($browse)
    $browse.Add_Click({
        $dialog=New-Object Windows.Forms.OpenFileDialog;$dialog.Filter='KeePass database (*.kdbx)|*.kdbx'
        $dialog.InitialDirectory=Join-Path $env:LOCALAPPDATA 'ComicDiaryRecovery'
        if ($dialog.ShowDialog() -eq 'OK') { $file.Text=$dialog.FileName }
        $dialog.Dispose()
    })
    $label=New-Object Windows.Forms.Label;$label.Text='Мастер-пароль Recovery Kit';$label.SetBounds(18,180,680,22);$form.Controls.Add($label)
    $password=New-Object Windows.Forms.TextBox;$password.UseSystemPasswordChar=$true;$password.SetBounds(18,205,680,25);$password.MaxLength=4096;$form.Controls.Add($password)
    $confirm=New-Object Windows.Forms.CheckBox;$confirm.SetBounds(18,250,680,45)
    $confirm.Text='Этот обновлённый Recovery Kit уже сохранён независимо (KDBX в Telegram), мастер-пароль хранится отдельно.'
    $form.Controls.Add($confirm)
    $status=New-Object Windows.Forms.Label;$status.SetBounds(18,350,680,75)
    $status.Text='Не присылай пароли, токены или содержимое KDBX в чат.';$form.Controls.Add($status)
    $connect=New-Object Windows.Forms.Button;$connect.Text='Авторизоваться и проверить — без загрузки backups';$connect.SetBounds(18,305,680,32);$form.Controls.Add($connect)
    if ($ExistingConnectionRoot) { $connect.Text='Продолжить проверку — без нового входа и загрузки backups' }
    if ($RecoveryVerificationOnly) { $connect.Text='Проверить восстановленный Kit — чистый config, только чтение' }
    $script:ownerConnectionBusy=$false
    $form.Add_FormClosing({param($sender,$eventArgs) if($script:ownerConnectionBusy){$eventArgs.Cancel=$true}})
    $connect.Add_Click({
        if (-not $confirm.Checked -or -not $file.Text -or $password.Text.Length -lt 20) { $status.Text='Выбери KDBX, введи мастер-пароль и подтверди независимую копию.';return }
        $connect.Enabled=$false;$browse.Enabled=$false;$script:ownerConnectionBusy=$true
        $password.ReadOnly=$true;$file.ReadOnly=$true;$confirm.Enabled=$false
        $status.Text='Открываем Kit и Google. Подтверди вход в браузере; ожидание авторизации до 10 минут.';$status.Refresh()
        $secrets=$null;$process=$null;$updated=$false;$connectionLock=$null;$stage='LOCK_RECOVERY';$helperFailureCode=$null
        try {
            $lockPath=Join-Path $env:LOCALAPPDATA 'ComicDiaryRecovery\.connect.lock'
            [void](Assert-LocalPath $lockPath)
            $lockDirectory=[IO.Path]::GetDirectoryName($lockPath)
            if (-not (Test-Path -LiteralPath $lockDirectory)) {
                [void](New-Item -ItemType Directory -Path $lockDirectory)
                Set-PrivateAcl $lockDirectory
            }
            $connectionLock=[IO.File]::Open($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
            $stage='READ_RECOVERY_KIT'
            if ($RecoveryVerificationOnly -and [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($file.Text)) -ieq
                (Join-Path $env:LOCALAPPDATA 'ComicDiaryRecovery')) { throw 'USE_INDEPENDENTLY_RECOVERED_KIT_COPY' }
            $sourceKitHash=(Get-FileHash -LiteralPath $file.Text -Algorithm SHA256).Hash
            $secrets=Read-OwnerRecoveryMaterial $file.Text $password.Text -RequireFolderIds:$RecoveryVerificationOnly
            $stage='PREPARE_PRIVATE_FOLDER'
            if ($ExistingConnectionRoot) {
                $root=[IO.Path]::GetFullPath($ExistingConnectionRoot)
                if ([IO.Path]::GetDirectoryName($root) -ine [IO.Path]::GetFullPath($env:LOCALAPPDATA) -or
                    [IO.Path]::GetFileName($root) -notmatch '^ComicDiaryOffsite-Connect-[a-f0-9]{32}$') { throw 'INVALID_CONNECTION_ROOT' }
                [void](Assert-LocalPath $root)
                $privateRclone=Join-Path $root 'rclone.exe'
            } else {
            $root=Join-Path $env:LOCALAPPDATA ('ComicDiaryOffsite-Connect-'+[Guid]::NewGuid().ToString('N'))
            [void](New-Item -ItemType Directory -Path $root)
            $acl=New-Object Security.AccessControl.DirectorySecurity;$acl.SetAccessRuleProtection($true,$false)
            $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;$acl.SetOwner($sid)
            foreach($identity in @($sid,(New-Object Security.Principal.SecurityIdentifier('S-1-5-18')),(New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')))) {
                $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
            }
            Set-Acl -LiteralPath $root -AclObject $acl
            $privateRclone=Join-Path $root 'rclone.exe';Copy-Item -LiteralPath $RcloneExe -Destination $privateRclone
            }
            $helper=Join-Path $PSScriptRoot 'connect_owner.py'
            $info=New-Object Diagnostics.ProcessStartInfo
            $helperArgs=@($helper,'--rclone-exe',$privateRclone,'--state-root',$root)
            if ($ExistingConnectionRoot) { $helperArgs+='--resume-existing' }
            if ($RecoveryVerificationOnly) { $helperArgs+='--verify-recovery' }
            $info.FileName=$PythonExe;$info.Arguments=Get-WindowsArguments $helperArgs
            $info.UseShellExecute=$false;$info.CreateNoWindow=$true
            $info.RedirectStandardInput=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
            $info.EnvironmentVariables.Clear()
            foreach($name in @('SYSTEMROOT','WINDIR','PATH','TEMP','TMP','USERPROFILE','LOCALAPPDATA')) {
                $value=[Environment]::GetEnvironmentVariable($name)
                if ($null -ne $value) { $info.EnvironmentVariables[$name]=$value }
            }
            $stage='START_HELPER'
            $process=New-Object Diagnostics.Process;$process.StartInfo=$info
            if (-not $process.Start()) { throw 'CONNECTION_PROCESS_NOT_STARTED' }
            $stdout=$process.StandardOutput.ReadToEndAsync();$stderr=$process.StandardError.ReadToEndAsync()
            $process.StandardInput.Write(($secrets|ConvertTo-Json -Compress));$process.StandardInput.Close()
            $stage='OAUTH_PREFLIGHT'
            while (-not $process.WaitForExit(100)) { [Windows.Forms.Application]::DoEvents() }
            if ($process.ExitCode -ne 0) {
                try {
                    $failure=$stdout.Result|ConvertFrom-Json
                    if ($failure.status -eq 'FAILED' -and $failure.reason -match '^[A-Z_]{1,80}$') {
                        $helperFailureCode=$failure.reason
                        $status.Text='Остановлено: '+$failure.reason+'. Backups не загружены.'
                        [void][Windows.Forms.MessageBox]::Show($status.Text,'Подключение остановлено','OK','Warning')
                    }
                } catch { }
                throw 'PREFLIGHT_FAILED'
            }
            $proof=$stdout.Result|ConvertFrom-Json
            if ($proof.status -ne 'CONNECTED_PREFLIGHT_ONLY' -or $proof.backupUploads -ne 0) { throw 'UNEXPECTED_CONNECTION_RESULT' }
            $stage='UPDATE_RECOVERY_KIT'
            Update-OwnerRecoveryConnection $file.Text $password.Text $secrets $proof -VerifyOnly:$RecoveryVerificationOnly
            if ($RecoveryVerificationOnly -and (Get-FileHash -LiteralPath $file.Text -Algorithm SHA256).Hash -cne $sourceKitHash) { throw 'RECOVERY_SOURCE_CHANGED' }
            $updated=$true;$password.Clear();$secrets=$null
            if ($RecoveryVerificationOnly) {
                $status.Text='Чистый config из скачанного Kit проверен на этом ПК. ID папок совпали, исходная KDBX не изменена. Uploads OFF.'
                [void][Windows.Forms.MessageBox]::Show("Проверка из Kit выполнена на этом ПК.`r`nСтарый config и DPAPI не читались; ID папок совпали.`r`nРезультат: $root\preflight.json`r`nОблачные папки и backups не создавались. Копия KDBX не изменена.",'Recovery Kit — clean config PASS','OK','Information')
                return
            }
            $status.Text='Подключение и preflight успешны. Теперь обнови независимую копию KDBX. Backups ещё не загружены.'
            [void][Windows.Forms.MessageBox]::Show("Подключение проверено, config зашифрован.`r`nПубличный результат: $root\preflight.json`r`n`r`nВ Recovery Kit добавлены ID папок. Сохрани ОБНОВЛЁННУЮ KDBX в Telegram.`r`nСообщи агенту только результат и путь preflight.json. Секреты не присылай.",'Preflight готов — uploads OFF','OK','Information')
        } catch {
            $safeCode=Get-OwnerConnectionFailure $_ $stage
            if ($stage -eq 'OAUTH_PREFLIGHT' -and $null -ne $helperFailureCode) { $safeCode=$helperFailureCode }
            $status.Text='Остановлено: '+$safeCode+'. Backups не загружены. Пришли только этот код.'
        } finally {
            $password.Clear();$secrets=$null;$script:ownerConnectionBusy=$false
            if ($null -ne $process) { $process.Dispose() }
            if ($null -ne $connectionLock) { $connectionLock.Dispose() }
            if (-not $updated) { $connect.Enabled=$true;$browse.Enabled=$true;$password.ReadOnly=$false;$file.ReadOnly=$false;$confirm.Enabled=$true }
        }
    })
    if ($VerifyFormOnly) { $form.Dispose();Write-Output 'OWNER_CONNECT_GUI=PASS; no Kit read, no OAuth or cloud calls';exit 0 }
    [void]$form.ShowDialog();$password.Clear();$form.Dispose()
} catch { Write-Output 'OWNER_CONNECT_UI_FAILED_STOP';exit 1 }
