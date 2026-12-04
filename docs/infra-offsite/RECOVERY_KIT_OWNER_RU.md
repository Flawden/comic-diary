# Recovery Kit в KeePass — действие владельца

Никакие реальные crypt-ключи пока не созданы. Подготовлена локальная GUI-процедура
New-RecoveryKit.ps1. Владелец вводит мастер-пароль в masked-поля, без передачи
агенту/терминальным аргументам. Скрипт не использует clipboard, не открывает Google
и не загружает backups. Закрытие формы ничего не активирует.

## Что получится

Отдельный KDBX4, Argon2id и шифрование KeePass. Внутри защищённые поля: crypt
password, отдельный random salt, пароль encrypted rclone config, режимы имён и
файлов, repository/storage ID, OAuth client ID/secret (если введены), folder ID
(дополняется после создания), tokenless recipe rclone config, версии и подробная
инструкция чистого восстановления. Google access/refresh token в kit не требуется:
владелец авторизуется заново тем же собственным Desktop client/project.

Если OAuth client ещё не создан — можно создать **DRAFT** с полями-заглушками.
Он уже защищает crypt keys, но ещё не подтверждает полноту Recovery Kit.
После выбора клиента/создания каталога заполнить поля и конфигурацию в KeePass,
сохранить обновлённую независимую копию, снова проверить открытие. Только после
этого и всех OAuth/quota preflight разрешается upload.

Изначально файл хранится в `%LOCALAPPDATA%\ComicDiaryRecovery` с private ACL.
Это **рабочая**, не независимая копия. Сохранить вторую KDBX вне этого ПК и Google
аккаунта backups — например в другом уже доступном защищённом хранилище владельца.
Дополнительная зашифрованная USB-копия будет отдельным шагом. Мастер-пароль нужно
знать/хранить независимо от единственной базы, которую он открывает.

## Как запускать

Использовать проверенный KeePass 2.62 Portable, без plugins. Скрипт принимает
только reviewed binary SHA и Valid Authenticode Dominik Reichl перед LoadFile.
Portable ZIP SHA-256 сравнен с [официальной страницей](https://keepass.info/integrity.html).
Загрузка из другой версии требует нового review, не обхода проверки.

```powershell
powershell.exe -NoProfile -STA -File "C:\PATH\deploy\offhost\New-RecoveryKit.ps1" -KeePassExe "C:\TOOLS\KeePass.exe"
```

Не использовать transcript/screen recording/agent UI screenshot во время ввода.
После создания форма показывает только путь. Открыть KDBX в KeePass самостоятельно,
проверить три записи, закрыть, скопировать зашифрованный файл в независимое место
и открыть эту копию на другом доверенном устройстве. Агенту прислать только
«DRAFT сохранён независимо / копия открывается» или «финальный Kit проверен».
Не присылать KDBX, его содержимое, мастер-пароль или Google secrets.

## Перед cloud uploads: контрольная последовательность

1. Финальный Recovery Kit действительно сохранён независимо и открывается.
2. Собственный актуальный Desktop OAuth client: проект/ID сохранены, нет зависимости
   от общего rclone client. Владелец выбирает аккаунт и проходит Google consent.
3. Сверить выданные права: только drive.file. Смена client/project может потерять
   видимость старых app-authorized файлов; восстановление тестируется тем же
   клиентом на отдельной конфигурации, без старого config/DPAPI.
4. Проверить новый refresh-token цикл и повторную авторизацию на другом компьютере.
   Отдельная конфигурация на том же ПК — полезный drill, но не доказательство
   фактической авторизации на другом устройстве; нужен результат владельца.
5. Проверить private permissions родителя и репозитория, отсутствие shared drive,
   фактическую account quota и достаточность для замороженного набора 30 backups
   и семи архивов. Если scope недостаточен — стоп, не расширять молча.
6. Проверить свежий CI head PR #65. Только затем seed → full decrypted read-back
   → повтор без upload → реальный recovery через отдельный config из Kit.

Пока эти условия не подтверждены: OAuth UNKNOWN, quota UNKNOWN, real uploads 0,
cloud restore НЕ ВЫПОЛНЕН. Локальная KDBX репетиция не заменяет эти проверки.

## Personal client и локальное подключение (04.12.2026)

Владелец создал новый Personal Desktop client, включил Drive API в новом проекте,
обновил значения в отдельной записи №04 KeePass (UserName=полный Client ID,
Password=Client secret) и подтвердил сохранение зашифрованной KDBX в Telegram.
Crypt password/salt не пересоздавались. Старый External client не используется.
Personal mode привязан к аккаунту создателя и не имеет 7-дневного ограничения
Testing: [официальная справка](https://support.google.com/cloud/answer/15549945).
Сохранить тот же Personal project/client для будущего drive.file восстановления.

Owner-only `Connect-OwnerDrive.ps1` принимает существующую KDBX через файловый
диалог и мастер-пароль в masked-поле. Сначала сохранить и закрыть KeePass.
Клиент из отдельной записи №04 имеет приоритет; несколько подходящих записей
останавливают процесс. Ни агент, ни command line не получают secrets: JSON
передаётся в Python по анонимному stdin pipe. В rclone они передаются через
минимальное child environment. OAuth callback временный, только 127.0.0.1.

Форма запускает owner consent в обычном браузере с ровно drive.file, выполняет
реальный refresh grant и проверяет фактически возвращённый scope. Unknown или
расширенные scopes — STOP. Создаёт сразу encrypted rclone config (формат upstream
SecretBox через PyNaCl, без plaintext temp), рабочий DPAPI envelope, проверяет
quota, создаёт/проверяет private parent и repository directories. Не читает и
не загружает backup-файлы. Никаких RC daemon, VPS keys или scheduler changes.

После успеха добавляет ID папок/Personal metadata в существующую KDBX, сохраняя
все crypt-ключи и пользовательские записи. Требует заново сохранить независимую
копию Kit. Private рабочий каталог создаётся отдельно как
`%LOCALAPPDATA%\ComicDiaryOffsite-Connect-<random>`; содержит encrypted config,
DPAPI, private copy проверенного rclone, публичный `preflight.json` и OFF profile.
Этот config ещё не означает разрешённый автоматический upload.

Нужны reviewed KeePass 2.62, rclone 1.76.0 и Python 3.13 x64. Зависимости создания
encrypted config фиксированы с wheel SHA в
`deploy/offhost/owner-connection-requirements-win-py313.txt` (PyNaCl 1.6.2/cffi/pycparser).
Это отдельный local environment, application dependencies не меняются.

Перед seed по-прежнему нужны актуальный CI, замороженный проверенный список
ровно 30 backups/семи архивов, фактический quota budget, обновлённый независимый
Kit и проверка повторной авторизации с другого компьютера/отдельного clean config.
Не выдавать synthetic redirect/config tests за реальный OAuth preflight.

Продолжение после ошибки проверки папки: owner GUI поддерживает
`-ExistingConnectionRoot <private owned connection directory>`. Python получает
`--resume-existing`, сверяет сохранённый client ID/secret и repository path с
Kit, сравнивает deterministic crypt filename encoding с ключами Kit, проверяет
refresh scope и продолжает metadata preflight без нового браузерного входа.
Неверный клиент/пароль/salt или rotated refresh token — STOP. Никакого fallback
на другой Google-аккаунт или широкие scopes; профиль остаётся OFF. После успеха
всё равно сохранить обновлённую KDBX независимо и проверить clean восстановление.
