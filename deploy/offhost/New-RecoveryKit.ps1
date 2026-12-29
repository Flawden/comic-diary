param([Parameter(Mandatory=$true)][string]$KeePassExe,[switch]$VerifyFormOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
# Owner-operated LOCAL GUI only. Do not execute through a recorded remote UI,
# PowerShell transcript, screen capture or agent-owned browser session.
try {
    . (Join-Path $PSScriptRoot 'RecoveryKit-Core.ps1')
    Initialize-RecoveryLibrary $KeePassExe
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $form=New-Object Windows.Forms.Form
    $form.Text='Dracoteka — Recovery Kit (локально, без облака)'
    $form.ClientSize=New-Object Drawing.Size(690,460)
    $form.StartPosition='CenterScreen'
    $form.FormBorderStyle='FixedDialog';$form.MaximizeBox=$false
    $intro=New-Object Windows.Forms.Label
    $intro.SetBounds(18,15,650,95)
    $intro.Text="Создаём отдельную базу KeePass с ключами crypt и инструкцией восстановления.`r`nМастер-пароль введи здесь и запомни отдельно. Он не передаётся агенту.`r`nПока это DRAFT: OAuth и облачный каталог ещё не подключены.`r`nПосле создания сохрани KDBX вне этого ПК и аккаунта Drive с backups."
    $form.Controls.Add($intro)
    $fields=@{}
    $rows=@(@('master','Мастер-пароль базы KeePass (от 20 символов)',125),
            @('repeat','Повтори мастер-пароль',190),
            @('clientId','Собственный Desktop OAuth client ID (можно заполнить позже)',255),
            @('clientSecret','OAuth client secret (можно заполнить позже)',320))
    foreach($row in $rows) {
        $label=New-Object Windows.Forms.Label;$label.Text=$row[1];$label.SetBounds(18,$row[2]-22,650,20);$form.Controls.Add($label)
        $text=New-Object Windows.Forms.TextBox;$text.SetBounds(18,$row[2],650,25)
        $text.UseSystemPasswordChar=($row[0] -ne 'clientId');$text.MaxLength=4096
        $fields[$row[0]]=$text;$form.Controls.Add($text)
    }
    $status=New-Object Windows.Forms.Label;$status.SetBounds(18,405,650,48);$status.Text='Секреты не показываются в отчётах. Буфер обмена не используется.';$form.Controls.Add($status)
    $button=New-Object Windows.Forms.Button;$button.Text='Создать зашифрованный Recovery Kit';$button.SetBounds(18,365,440,32);$form.Controls.Add($button)
    $button.Add_Click({
        if ($fields.master.Text.Length -lt 20 -or $fields.master.Text -cne $fields.repeat.Text) {
            $status.Text='Пароль от 20 символов; оба ввода должны совпадать.';return
        }
        $button.Enabled=$false
        try {
            $root=Join-Path $env:LOCALAPPDATA 'ComicDiaryRecovery'
            if (-not (Test-Path -LiteralPath $root)) {
                [void](New-Item -ItemType Directory -Path $root)
                $acl=New-Object Security.AccessControl.DirectorySecurity
                $acl.SetAccessRuleProtection($true,$false)
                $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
                $acl.SetOwner($sid)
                foreach($identity in @($sid,(New-Object Security.Principal.SecurityIdentifier('S-1-5-18')),(New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')))) {
                    $rule=New-Object Security.AccessControl.FileSystemAccessRule($identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
                    $acl.AddAccessRule($rule)
                }
                Set-Acl -LiteralPath $root -AclObject $acl
            }
            $name='Dracoteka-Recovery-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8)+'.kdbx'
            $path=Join-Path $root $name
            $result=New-RecoveryDatabase $path $fields.master.Text $fields.clientId.Text.Trim() $fields.clientSecret.Text.Trim()
            if (-not (Test-RecoveryDatabase $path $fields.master.Text)) { throw 'REOPEN_FAILED' }
            $fields.master.Clear();$fields.repeat.Clear();$fields.clientSecret.Clear()
            $status.Text='DRAFT создан и повторно открыт. Облако не подключено.'
            [void][Windows.Forms.MessageBox]::Show("Recovery Kit создан и проверен:`r`n$path`r`n`r`nОткрой эту базу в KeePass своим мастер-паролем. Сохрани независимую копию и проверь её открытие на другом устройстве.`r`nСообщи агенту только результат. Пароли, файл KDBX и содержимое не присылай.",'Recovery Kit готов — требуется сохранение владельцем','OK','Information')
            $form.Close()
        } catch {
            $status.Text='Создание или проверка не завершились. Значения ошибок скрыты. Ничего в облако не отправлено.'
            $button.Enabled=$true
        }
    })
    $form.Add_FormClosed({foreach($field in $fields.Values){$field.Clear()}})
    if ($VerifyFormOnly) {
        $form.Dispose()
        Write-Output 'RECOVERY_GUI_CONSTRUCTION=PASS; no window, credentials or operational kit created'
        exit 0
    }
    [void]$form.ShowDialog()
    $form.Dispose()
} catch {
    # Never print exception details or form state. Fail closed before any OAuth.
    Write-Output 'RECOVERY_KIT_FAILED_OR_TOOL_NOT_VERIFIED'
    exit 1
}
