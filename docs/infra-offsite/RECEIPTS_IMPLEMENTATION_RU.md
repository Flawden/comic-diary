# INFRA-OFFSITE-01-RECEIPTS — подготовка к отдельной приёмке

Статус: **реализация подготовлена; установка и активация не разрешены этим документом**.
Автоматический BackupPull → Google Drive продолжает работать установленной версией
`e02f16b`. Подготовленные изменения не подключены к текущему SSH или планировщику.

## Граница SSH и привилегий

Сохраняются существующие key/authorized_keys, forced-command path и `restrict`.
В `ssh_entry.py` добавлен ровно literal `receipt`: без кавычек, пробелов, аргументов,
переменных, подстановок, путей и shell. `list/get` и их sudoers-rule не меняются.
Новая ветка вызывает фиксированный `/usr/bin/sudo -n -- …/receipt-wrapper`.
Wrapper без аргументов запускает `/usr/bin/env -i … /usr/bin/python3 -I -B` с
фиксированным скриптом. Окружение клиента, cwd, PYTHONPATH и пользовательские
модули не используются. Перед импортом проверяются root-owned non-writable
код и родители, отсутствие symlink/hardlink. Существующая effective SSH policy
проверяется read-only: PermitUserEnvironment=no, AcceptEnv только LANG/LC_*.

Новая sudoers-rule разрешает только wrapper с **пустым списком аргументов `""`**:
NOSETENV, NOLOG_INPUT, NOLOG_OUTPUT, NOPASSWD. Доступ к Python/shell/installer,
произвольным root-командам, env, PTY и forwarding не предоставляется. Портов,
listeners, новых SSH-ключей или прав к соседним проектам нет.

Используется существующая выделенная Ed25519 backup identity ПК для SSH и
подписи с отдельным SSHSIG namespace `comic-diary-offsite-v1`. Это не ротация ключа.
На VPS фиксируется ровно один public key/principal/namespace и SHA-256 key blob.
Private signing key, Google OAuth и crypt secrets на VPS не переносятся.
Владелец скомпрометированной PC signing identity может соврать о проверке —
подпись подтверждает доверенный узел, не является proof-of-possession всех байтов.

## Протокол

Один UTF-8 JSON через stdin, до **16384 байт** и **10 секунд на запрос целиком**.
Duplicate keys на любом уровне, trailing JSON, NaN/Infinity, extra fields,
неправильные типы, пути/env/commands и неизвестные actions отклоняются.

```json
{"schemaVersion":1,"action":"challenge","backupId":"backup-YYYYMMDDTHHMMSSZ-01234567","location":"pc","storageId":"pc-0123456789abcdef"}
{"schemaVersion":1,"action":"accept","envelope":{"payload":{},"signature":"…"}}
{"schemaVersion":1,"action":"status","backupId":"backup-YYYYMMDDTHHMMSSZ-01234567"}
```

Пример envelope выше только показывает структуру: `{}` не является допустимым
payload. Полная строгая схема — `offsite_receipts.validate_payload`.

Challenge привязан к latest успешному backup, canonical production manifest SHA,
каналу и одному из двух storage ID. Источник SHA — установленный read-only
exporter; большие dump/media на VPS повторно не читаются. Новый challenge требует
server backup не старше 36 часов, nonce живёт 2 часа. Валидный pending возвращается
повторно без нового nonce/даты; после погашения cooldown нового nonce — 60 секунд
на канал. Старый backup/другой SHA/storage/location не принимаются.

VERIFIED payload содержит `verifiedAt` и метод реальной проверки. FAILED payload
строго вместо него содержит `failedAt` и `FAILED_VERIFICATION_ATTEMPT`. Эти поля
взаимоисключающие; у ошибки не появляется новая дата успешной проверки.
Никакие provider error strings или причины с пользовательскими данными не подписываются.

Ed25519 проверяется настоящим `ssh-keygen -Y verify`, public signer pin и namespace.
На Linux signature передаётся через anonymous memfd, постоянного signature temp
на диске нет. Квитанция должна быть после issuedAt, не позже clock+5min и не старше
36 часов. Последовательность событий монотонна; старое событие не затирает новое.
Точный повтор принятого envelope возвращает прежний ACK/acceptedAt/verifiedAt,
не погашает следующий pending nonce и не меняет дату проверки.

## Состояние, ресурсы и перезапуск

Одна nonblocking flock-блокировка берётся **до** чтения stdin. Второй процесс
возвращает BUSY; текущий list/get не участвует в этой блокировке. BUSY и OFF не
выдаются за FAILED или подтверждение. Общий persisted rate — 20 запросов на
фиксированную минуту, включая неправильные тела. Превышение не создаёт журналы
или новые файлы. Clock rollback закрывает допуск до выравнивания времени.

Состояние `/var/lib/comic-diary-keeper/offsite`, root:root 0700:

| Файл | Назначение/предел |
|---|---|
| `.lock` | persistent root 0600; kernel flock снимается после завершения/kill/reboot |
| `ledger.json` | только pc/cloud, pending + последнее signed accepted; ≤32 KiB |
| `rate.json` | одна глобальная запись окна, ≤4 KiB |
| `audit.json` | последние 64 `{at,result}` без request/body/подписи/пути, ≤16 KiB |
| `.<slot>.pending` | один фиксированный scratch для каждого из трёх слотов, ≤32 KiB |

Не создаются файлы на backup ID, IP или произвольную строку. Scratch восстанавливается
только после проверки собственного фиксированного файла (regular, owner, mode,
nlink, размер); неизвестные ресурсы не трогаются. Запись — fsync(file), atomic
rename, fsync(directory), затем ACK. Сбой после rename учтён в rollback установщика.
На входной RPC заданы RLIMIT: CPU 4s, AS 128 MiB, NOFILE 64, FSIZE 128 KiB.
Суммарные собственные mutable slots/scratch ограничены примерно 192 KiB.

Это ограничивает собственный транспорт, но не обещает защитить весь sshd от
соединений с украденным ключом. SSH/sudo могут оставлять стандартные записи
соединения/фиксированного имени команды; их глобальная политика не меняется.
Запись stdin/stdout sudo для новой команды явно отключена. Никаких секретов,
Google URL, exception text и произвольных labels в своих журналах нет.

Flock/nonce/rate/ledger лежат на persistent storage, восстановление `/run` или
новые tmpfiles/systemd units не требуются. VPS не перезагружается для проверки.

## PC client и Keeper

Новый `receipt_client.py` и отдельный `receipt-client.example.json` — OFF по умолчанию.
Действующий cloud profile и `receiptTransportEnabled=false` не переключались.
После отдельной установки параметр BackupPull `-ReceiptConfigPath` подключит
клиент. Он использует существующие SSH/empty-config/key/known-hosts, strict host
checking, no forwarding/local/proxy command; remote command только literal receipt.
Входящий ответ тоже ограничен, timeout 45s, stderr не сохраняется.

Сначала повторяется pending envelope после потери ACK. Только затем запрашивается
новый nonce и выполняется новая проверка **конкретного latest backup**: PC — полные
семь size/SHA256 плюс managed manifest, Drive — полное decrypted чтение семи
объектов и commit manifest. Cached verification не получает новую дату.
Cloud connection создаётся лениво: проверка ПК не зависит от доступности Drive.
Ошибку проверки можно подписать как FAILED; успешной датой она не считается.
Outbox имеет ровно два фиксированных слота `pending.pc.json/pending.cloud.json`.

Доставка квитанций вызывается независимо от успеха preceding cloud stage, чтобы
показать PC VERIFIED / cloud FAILED, если cloud transfer недоступен. Все существующие
блокировки и PreserveExistingCopies сохраняются; эта версия на ПК пока не установлена.

Keeper читает atomic ledger snapshot без конкуренции с медленным stdin, заново
проверяет подпись/scope/возраст. Отдельно показывает VPS, домашний ПК и Google Drive,
конкретный backup ID и время успешной проверки. UNKNOWN — нет подтверждения/другой
backup/режим OFF, STALE — старое подтверждение, FAILED — signed failed attempt
или повреждённое подтверждение. Последняя отправленная Telegram-state не
обновляется при ошибке send. Destructive gates, Disk Guard и offHost retention
approval не меняются и не получают автоматического разрешения из этих квитанций.

## Exact host scope и пакет приёмки

`build_receipt_bundle.py` собирает пакет OFF с точными исходниками, owner public
pin/policy, `bundle.json`, HOST_DIFF.patch и SHA256SUMS. Секретов в пакете нет.
Конкретные checksum/diff зависят от снятой read-only baseline; включены в
переданный владельцу пакет, не подменяются универсальным примером.

Меняются только 2 существующих code-файла:
- `/usr/local/lib/comic-diary-backup-pull/ssh_entry.py` (mode 0755);
- `/usr/local/lib/comic-diary/keeper/keeper.py` (mode 0600).

Создаются 8 файлов: 5 helper/wrapper в exporter program dir (код 0644, wrapper
0755), `/etc/sudoers.d/comic-diary-offsite-receipts` (0440),
`/etc/comic-diary/offsite-public.json` и `offsite-allowed-signers` (0600).
Все root-owned. Ещё создаётся persistent state dir/.lock, но не service/unit.
`exporter.py`, прежний sudoers и authorized_keys только сверяются по hash.
Root state, исходные backups, сроки хранения и ключи не удаляются.

## Будущая установка — сейчас НЕ выполнять

1. Отдельная приёмка exact bundle, SHA и diff владельцем. Проверить существующий
   канал/backup/контейнеры/место, отсутствие конфликтующей установки, нужный
   public signer, неизменность baseline и эффективных SSH environment ограничений.
2. Перенести пакет в root-owned staging с root-owned non-writable родителями,
   проверить переданный SHA256SUMS и SHA самого installer **до исполнения root**.
   Не исполнять root код из user-writable staging. Это не операция backup SSH-key.
3. Запустить read-only план (sudo/root operator, не restricted key):
   `python3 install_receipts.py --bundle /ROOT_OWNED_REVIEWED_DIR --expect-plan-sha REVIEWED_BUNDLE_JSON_SHA`.
   Без apply flag записей нет. Изменённый baseline/unknown resource/неверные права,
   hash, policy ON или sudoers syntax останавливают процедуру.
4. Только после отдельного разрешения добавить `--apply-owner-approved`.
   Снимки исходников/режимов сохраняются в scoped `receipt-install-<uuid>`.
   Зависимости и OFF policy ставятся сначала, SSH entry/Keeper — последними,
   атомарно по файлу. Сервисы/SSH не перезапускаются, units и config Telegram не трогаются.
5. Проверить list/get и receipt=OFF. Оставить OFF до отдельного решения об активации.
   Затем отдельно включить host policy и PC locations=[pc], выполнить свежий
   bounded local recheck, убедиться в PC VERIFIED / Drive UNKNOWN через Keeper
   root-local `--copies`. Только затем locations=[pc,cloud], fresh challenge и
   реальный full read-back, сверить конкретный backup/SHA/verifiedAt.
6. Для отката сначала вернуть reviewed OFF policy. `install_receipts.py --rollback
   /var/lib/comic-diary-keeper/receipt-install-<uuid>/rollback.json` проверяет все
   installed hashes/snapshots до изменений, берёт receiver lock, возвращает старый
   SSH entry прежде helper removal и восстанавливает старый Keeper. Удаляются
   только exact hash-matched новые code/config/rule; state/audit/nonce и backups
   сохраняются. Drift останавливает откат. PC ReceiptConfig отключается отдельно;
   обычный cloud BackupPull остаётся включённым.

## Матрица проверок

Portable/unit: strict schemas/extra fields/JSON duplicates/NaN/oversize; реальные
Ed25519 подписи; испорченная подпись и ledger; wrong backup/SHA/storage/channel;
expired/future/used nonce; cooldown, replay, loss of ACK; PC/cloud independent
FAILED/VERIFIED; default OFF; bounded SSH reply/timeout/literal argv; rate restart,
clock rollback, audit64, fixed scratch, реальные pipe deadline; installer default
plan/no writes, exact scope/baseline drift, OFF install, rollback, failure after
rename, unknown target and backup sentinel preservation; Keeper dates/states/send failure.

Отдельный `check_receipt_host.py` требует явно маркированный disposable Docker
fixture и никогда не предназначен для VPS. В нём настоящие unprivileged user/sudo,
visudo, memfd/Ed25519, 10s slow input + параллельный BUSY, concurrency acceptance,
corrupt ledger, restart/idempotent ACK, rate20 и list/get. После установки только
тестовых пакетов сеть контейнера отключена; production данные не используются.
VPS reboot, live transport probes или реальная отправка Keeper на этом этапе не нужны.

## Репозиторий

PR #65 остаётся feature/draft, UNKNOWN/full не обходится. Host-only classifier/context
patch не применяется. Изменений workflow/branch protection/deployment/gates нет.
Bootstrap политики — со следующим отдельно согласованным продуктовым релизом.
К INFRA-BACKUP-02 и установке транспорта без отдельного согласования не переходить.
