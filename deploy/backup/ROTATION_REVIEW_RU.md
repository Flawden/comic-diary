# INFRA-SPACE-FINAL: ротация V1 для отдельной приёмки

Статус: **исходники подготовлены, на VPS/ПК не установлены, политика OFF**.
Это не миграция на restic/V2 и не новый сервис. Рабочие V1, расписания и текущий
`keep=14` на VPS остаются прежними до отдельного решения владельца.

## Поведение

- Сохраняются минимум семь последних успешных поколений, представители семи
  последних дней по МСК, latest и все явно перечисленные `protected`, `pinned`,
  `preDeploy`, `restoreRequired`. Несколько копий за день могут увеличить число.
- Только `/opt/comic-diary/backups/automatic/backup-<UTC>-<8hex>`, только семь
  ожидаемых V1-файлов. Исторические экспорты, Docker-архивы, другие каталоги,
  образы, тома и соседние проекты в эту область не входят.
- Существующий BackupPull после штатных latest-квитанций при отдельном opt-in
  получает один старейший разрешённый сервером кандидат. Полностью перечитывает
  его PC-копию и все decrypted V1 cloud objects + committed manifest. Повторно
  использует действующую Ed25519-идентичность и строгий V1 payload/namespace.
- Исторические challenge/accept отделены от latest ledger. Подпись, nonce,
  manifest SHA, storage IDs, сроки и идемпотентный ACK проверяются прежними
  функциями. `verifiedAt` появляется только после реального чтения. FAILED
  отменяет возможность очистки этого поколения. Latest VERIFIED не подходит.
- Политика допускает доказательства не старше **900 секунд**, проверяя возраст
  повторно перед unlink; по одной точной копии на root-запрос, не более восьми
  запросов за обычный PC-запуск. Нет ПК/облака, proof/nonce/manifest неверен,
  часы расходятся, lock занят, floor повреждён, pin baseline неизвестен,
  inode/права/план изменились, open FD/cwd/root, ссылки/mount/лишние файлы — HOLD.
- Все сохранённые поколения перед удалением кандидата проверяются по SHA.
  Используются четыре существующих NB lock-файла, без их пересоздания.
  Только точные `unlink(dir_fd=...)` и `rmdir` опустевшего кандидатного каталога.
- В существующий Keeper добавлен отдельный RETENTION_HOLD. Ошибка очистки не
  превращает исправную VPS-копию в FAILED. Уведомления не содержат exception
  text, provider output или секретов. Остаются прежние dedup/reminder правила.
- Перед unlink пишется APPLYING в фиксированный атомарный status slot. При
  частичной ошибке — PARTIAL_HOLD; автоматическое продолжение неизвестного
  состояния запрещено. Семь сохранённых поколений не затрагиваются. После
  рестарта неполный кандидат не проходит checksum inventory: HOLD и разбор
  владельцем, без широкого `rmtree` или удаления неизвестных ресурсов.

## Разделение audit и удаления

Примеры двух конфигураций рядом с этим файлом: server `enabled=false`,
`destructiveApproval=null`, `protectedBaselineConfirmed=false`; PC `enabled=false`,
`dryRun=true`. Пустые списки pins **не являются подтверждённым baseline**.

Для audit после отдельного согласования нужны server enabled + подтверждённый
текущий protected baseline, PC enabled/dryRun=true. Деструктивное согласование
остаётся null. Собираются реальные индивидуальные proofs, root dry-run проверяет
все условия, но ничего не удаляет. Для удаления нужны одновременно отдельное
`destructiveApproval=INFRA-SPACE-FINAL-BACKUP-ROTATION-APPROVED` и PC dryRun=false.

Создание нового backup всегда выполняет лишь планирование, без удаления.
Удаление запрашивает существующий PC receipt hook после свежих двух проверок.
Параллельного timer/service нет. При потерянном ACK повтор того же удалённого ID
не удаляет следующую копию: план уже другой, возвращается HOLD.

## Транспорт и доверие

Сохраняются forced command `receipt`, list/get, ключи, authorized_keys, sudoers,
SSHD configuration, отсутствие shell/PTY/forwarding и произвольных путей/argv.
Расширяется только строгий JSON whitelist обработчика: rotation-candidate,
history-challenge, history-accept, rotation-dry-run, rotation-apply. Это расширение
capability **требует явной приёмки исходников и установки**, сейчас не активно.

Общие byte/memory/fd/rate/audit limits сохранены. Старые операции остаются с
4 CPU-с/10 с. Только policy-gated dry-run/apply получают 12 CPU-с/30 с для
ограниченного checksum scan; нужен имеющийся у root CAP_SYS_RESOURCE, наличие
обязательно проверить до установки. PC timeout остаётся 45 с. Недоступность
capability/лимита — отказ, а не обход. Состояние истории ограничено восемью
слотами и 32 KiB; очищаются только собственные public receipt slots уже
отсутствующих серверных поколений, никогда резервные данные.

Как и V1, подписанная квитанция — доверенное заявление owner-PC после проверки,
не криптографическое доказательство против компрометации самого доверенного ПК.
Новых ключей/криптографии/систем хранения нет. Native manifest/receipts V2 не
реализованы; restic-пилот не участвует в разрешении удаления V1-архивов.

## Точный состав будущей установки

1. `/usr/local/lib/comic-diary/backup.py` — новый guard вместо слепого keep=14.
2. `/usr/local/lib/comic-diary/backup_rotation.py` — новый модуль, root:root 0600.
3. `/usr/local/lib/comic-diary-backup-pull/receipt_receiver.py` — история V1.
4. `/usr/local/lib/comic-diary-backup-pull/receipt_transport.py` — fixed JSON ops.
5. `/usr/local/lib/comic-diary/keeper/keeper.py` — отдельное предупреждение.
6. `/etc/comic-diary/backup-rotation.json` — новый OFF policy, root:root 0600.
7. Отдельный versioned PC runtime: обновить только `receipt_client.py`, сохранив
   прежний runtime целиком; остальные нужные F8-файлы копировать без изменений.
8. Рядом с действующим `receipt-policy.json` — новый
   `backup-rotation-client.json` с private ACL и OFF/dryRun=true.

State: фиксированные `retention-status.json` и ограниченный журнал 32 удалений
`retention-history.json` в automatic root, а также `history.json`
в существующем private receipt root; максимум двух pending envelopes на candidate
в existing PC outbox/history. Не менять существующие state files вручную.
Внешний архив приёмки содержит exact Git diff, передаваемые исходники и SHA-256.

## Установка: только после отдельного согласования

**OFF меняет прежнее поведение keep=14:** после замены backup.py новые backup
продолжают создаваться, но прежнее автоматическое удаление отключено. OFF не
является долгосрочной политикой хранения. Предпочтительно устанавливать после
стабилизации диска, с назначенным окном приёмки audit/активации и проверкой роста
в течение следующих суток. При нынешнем размере это около 0.18 GiB в сутки
без верхнего предела. Нельзя компенсировать накопление неразрешённым удалением
или автоматически возвращать слепой prune старого backup.py.

Не использовать полный `deploy/backup/install.sh` для этого работающего VPS:
bootstrap installer штатно запускает backup и управляет timer. Его исходник
обновлён для будущего нового VPS, но текущая процедура — scoped source update.

1. Зафиксировать принятый Git SHA и проверить SHA всех файлов bundle; сравнить
   существующие host/PC хеши, владельцев/права с baseline. Drift — HOLD.
2. Повторить health восьми running контейнеров, timers/backup/receipts/free space,
   clock sync, effective forced-command ограничения, CAP_SYS_RESOURCE. Проверить
   отсутствие deployment/rollback/backup/restore и захватить те же четыре locks
   плюс существующий receipt lock, все NB. Ничего не пересоздавать.
3. Сохранить rollback snapshot **точных** файлов/режимов/владельцев/хешей, PC task
   XML/action и старый runtime. Проверить отсутствие symlink/чужих ресурсов.
4. OFF policies установить до переключения исходников. Сначала новый модуль,
   затем backup.py, receiver, transport, Keeper — каждый через отдельный
   root-owned файл 0600 и атомарный rename. Между заменами OFF/пустой baseline
   запрещают удаление. Нового SSH key/sudoers/unit/timer нет; SSH и контейнеры
   не перезапускать. Рабочее расписание не менять.
5. Read-only `backup.py --status`, `backup.py --retention-dry-run` (OFF JSON),
   существующие list/get/latest status, Keeper и hashes. Новые JSON ops при OFF
   не должны дать кандидат/удаление. V1 должен продолжить доставку.
6. Только после приёмки OFF-установки — новое подтверждение актуального protected
   baseline и отдельный audit-only opt-in. Контролируемый запуск нового клиента
   согласовывать как проверку, не выдавать его за естественный BackupPull.
7. После приёмки свежего dry-run и нового точного списка — отдельное разрешение
   на два destructive gates. Это не предусмотрено текущим этапом.

## Откат и аварийное отключение

Сначала PC rotation enabled=false, затем server enabled=false и consent=null;
под существующими NB leases заменить OFF policy атомарно. V1 остаётся включённым.
Старый PC task action восстановить из snapshot, не меняя triggers/principal/
settings/PreserveExistingCopies; вернуть старые receiver/transport/Keeper файлы
с их точными хешами/режимами. Backup creation безопасно оставить на новом
OFF guard + модуле: при OFF он не зависит от новых receipt методов и сохраняет
все поколения. Это минимальный безопасный rollback функциональности ротации.

Полный возврат старого backup.py вернёт прежний слепой prune сверх14. Такой
возврат требует отдельного решения владельца и проверки текущего количества,
не выполняется автоматически при ошибке нового guard. Не удалять новые backup
данные/образы/тома/неизвестные state ресурсы ради rollback. PARTIAL_HOLD сначала
инвентаризировать и сверить независимые копии; ручное восстановление/удаление
остатка — только по отдельному точному решению. Никаких application deployments.

## Проверки

Дополнение после замечаний к SHA244afdf: финальный retention-status пишется
до освобождения тех же leases; при неудаче захвата lock статус не меняется.
Существующие APPLYING/PARTIAL_HOLD и owner-review fence сохраняются побайтно.
Если финальный commit статуса не удался после unlink, остаётся APPLYING для
ручного разбора. Конкурентный regression использует два реальных процесса,
приостанавливая победителя перед финальным REMOVED/PARTIAL_HOLD commit.

Dry-run и apply используют общий dependencies(): fd/cwd/root и mountinfo своей
и доступных чужих process namespaces. Проверяются mountpoint и mount root,
включая bind кандидата в посторонний target на той же filesystem. Недоступный,
пустой, повреждённый или чрезмерный mountinfo — HOLD. Audit отражает препятствия
на момент проверки; apply повторяет проверки и не полагается на старый dry-run.
Валидные nsfs roots вида net:[inode] поддерживаются отдельно от filesystem
paths, но их mount target всё равно проверяется. Неизвестный формат — HOLD.

Фактический /run/lock на VPS — root:root 1777. Только для двух фиксированных
runtime lock-путей допускается этот root-owned sticky parent. Все прочие
ancestor checks, запрет symlink/hardlink, root-владение и отсутствие записи
для группы/остальных у файла сохраняются. После O_NOFOLLOW-open сверяются
dev/inode/owner/mode/nlink до flock. Права и lock-файлы VPS не меняются.

Linux filesystem tests: floor/daily/pins, точечное удаление, OFF/audit/consent,
неверные/stale/failed/future/missing proofs, outages, checksum corruption,
symlinks/hardlinks/unknown files, NB locks, plan/policy/time drift, открытый FD,
частичный unlink, отсутствие секретов. Existing offhost/transport regression
и новые historical tests используют **настоящий OpenSSH Ed25519**. Отдельный
synthetic root-entrypoint drill запускает реальный установленный path/layout
целиком в disposable tmpfs: OFF → audit → отказ без consent → одно удаление,
семь сохранены, latest V1 ledger не затронут. VPS/реальные backups не монтируются.
