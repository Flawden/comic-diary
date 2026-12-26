# INFRA-OFFSITE-01 — подготовка, 03.12.2026

Актуальное состояние 04.12.2026: owner preflight рабочего аккаунта УСПЕШЕН,
exact drive.file + refresh, private parent/repository, encrypted config.
Uploads/receipts OFF. Владелец подтвердил обновлённую независимую KDBX в Telegram.
Повторно сверены SHA всех 30 production backups и семи исторических архивов:
4 332 013 716 B (~4,03 GiB), latest backup-20261204T001901Z-54e5489b. Новый состав
отличается от вчерашнего из-за штатного daily backup; старый перечень не используется.
Cloud quota свободно 16 105 986 630 B. До передачи ещё проверять frozen plan,
точный quota budget и актуальный CI. Real backup uploads: 0.

Второго ПК у владельца нет. Подготовлена, но ещё НЕ СОГЛАСОВАНА как замена
проверка скачанной из Telegram KDBX с fresh config на том же ПК, без старого
config/DPAPI, с новой owner authorization и сверкой прежних folder IDs. Это
явно SAME_PC, не физический другой компьютер. До согласования замены и успешного
теста начальная загрузка не разрешается. Kit verify-only не изменяет; тесты
на это и на client/folder rebind PASS. 10 connection unit tests PASS.

Последняя read-only проверка VPS: восемь рабочих контейнеров running, healthchecks
healthy, Keeper/Disk Guard/backup timers active, свободно 8 483 971 072 B (~7,90 GiB).
Никаких host mutations, application deployment, merge и retention changes.

Последнее исправление 04.12.2026: причина PRIVATE_FOLDER_OR_ID_NOT_CONFIRMED_STOP
установлена в pinned rclone source — lsjson --stat для remote root синтезирует
директорию без native ID/metadata. Теперь проверяется точный уникальный child из
parent listing с --metadata/--original. Явный owner-only ACL разрешён; nonowner,
unknown, duplicate name, shortcut/ID mismatch и missing permissions отклоняются.
Защита не заменена допущением private-by-default.

Read-only реальная проверка существующего рабочего подключения подтвердила
private parent. Google quota: total 16 106 127 360 B, free 16 105 986 630 B.
Это пока **только parent**, не полный repository preflight. Backup uploads 0.
Ни plaintext config, ни tokens/owner permissions агенту не выводились.

Owner GUI дополнен resume-existing: без новой OAuth browser authorization,
но с обязательным совпадением client ID/secret, storage path и crypt key/salt
с Kit. Непрерывность crypt проверяется локальным deterministic filename encoding
на фиксированном synthetic имени (без upload/файла) и negative salt/client tests.
Повторно проверяется точный refresh scope; token rotation останавливает resume.
Config и ключи не пересоздаются. Profile/upload/scheduler остаются OFF.

9 connection unit tests и 29 offsite regressions PASS. Synthetic real rclone
config/DPAPI/loopback/resume continuity PASS, несовпадение client/salt отклонено;
PS5.1 suite и construction новой формы PASS. Реальный repository preflight,
обновление независимого Kit, clean reauthorization, seed/read-back и cloud restore
ещё ожидаются. Задача НЕ ЗАКРЫТА; merge/application deployment не выполнялись.

Текущий статус 04.12.2026: владелец выбрал рабочий Google-аккаунт Никиты вместо
предыдущего личного аккаунта и сообщил о создании нового Personal client/API.
Подключение с новым клиентом ещё ожидается. Предыдущий вход дошёл до создания
encrypted config и DPAPI, но preflight не завершился с LOCAL_RCLONE_REQUEST_FAILED.
Точная команда/причина старой ошибки не сохранена: stderr не журналировался.
Старый config агент не расшифровывает и личный аккаунт повторно не подключает.

Улучшена безопасная диагностика: fixed stage+reason enum для config/quota/mkdir/
OAuth, distinction API_DISABLED/SCOPE_INSUFFICIENT/account/network/TLS, публичный
progress marker без секретов. Сырые stderr/URL/token values не выводятся и не
сохраняются. UI сохраняет конкретный helper failure code после закрытия диалога.
8 connection security unit tests PASS; actual synthetic rclone-config/DPAPI/
loopback checks PASS; KeePass SDK и PS5.1 suite PASS. Это **не подтверждение**, что
неизвестная ошибка старого аккаунта устранена. Для нового аккаунта нужен один
контролируемый owner OAuth/preflight. До успешного preflight uploads OFF.

Обновление 04.12.2026: владелец подтвердил открытие KDBX и независимую копию в
Telegram, создал Personal Desktop client, сохранил его в отдельной записи №04
и включил Drive API нового проекта. Реальная OAuth-авторизация ещё ожидается.
Подготовлена owner-only форма `Connect-OwnerDrive.ps1`: секреты только в masked
GUI/anonymous pipe/child env, точный drive.file refresh grant, сразу encrypted
config, DPAPI, quota/private parent+folder preflight; upload и scheduling OFF.
PyNaCl 1.6.2/cffi/pycparser — отдельные local-only dependencies с wheel SHA.
Документированный чистый config из Kit не требует DPAPI исходного ПК.

Проверки нового шага: 6 unit security tests PASS (scope, malformed metadata,
env isolation, secret-free errors), 29 Windows offsite regression PASS,
PS5.1 parser/BackupPull PASS, GUI construction PASS; synthetic реальный rclone
config decrypt/wrong password, DPAPI roundtrip и loopback OAuth redirect PASS.
В synthetic тесте Google не контактировался. KeePass SDK test PASS для отдельной
записи Personal и обновления metadata без изменения secrets/storage ID.
Ни operational KDBX, ни реальные secrets агентом не открывались.

Остаток прежний: owner OAuth и фактический preflight → обновлённый независимый
Kit → другое устройство/clean-config reauthorization → текущий CI/source freeze
→ seed/full read-back/repeat → реальный cloud restore. Нет real uploads,
host installation, merge, application deployment или изменений retention.

**Не активировано. Задача не закрыта.** Выполнены аудит, отключённая реализация,
локальные тесты и репетиция восстановления. Для реального облака требуется
участие владельца согласно пункту 10 ТЗ. Реальных uploads: **0**.

## Аудит и место

Перепроверены SHA-256 всех семи файлов каждой из 30 копий BackupPull на ПК и
семи исторических архивов. Существующий restricted list/get канал работает;
в момент инвентаризации на VPS 14 копий, latest
`backup-20261203T001749Z-639ca585`. Существующие task/retention не изменены.

| Набор | Объём |
|---|---:|
| 30 production backups на ПК | 2 537 384 170 B |
| Семь historical archives | 1 605 895 005 B |
| Всего payload | 4 143 279 175 B ≈ 3,86 GiB |
| Уникальные файлы по SHA-256 | 4 143 244 524 B |
| Экономия whole-file dedup | 34 651 B, практически нулевая |

Дополнительно резервируются небольшие recovery-файлы/манифесты и crypt overhead.
Фактический **облачный** объём и квота UNKNOWN: Google не авторизован. Первоначальный
объём ожидается около 4,15 GB; это прогноз, не результат загрузки. Лимит примера
12 GiB + запас account quota 512 MiB — выключенная конфигурация, не тариф.
Без очистки при верхней оценке 196 MB/день дополнительные 30 дней дают около
5,9 GB; вместе около 10 GB. До 12 GiB от текущего payload примерно 44 дня при
таком темпе, а реальный запас меньше из-за Gmail/Photos/других данных и overhead.
Неизвестная или недостаточная quota останавливает передачу до первого upload.

Места на VPS offsite сейчас не освободил: локальные backups и retention сохранены.
Аудит опирается на отдельные подтверждения VPS и ПК; факт существования одной
копии не выдаётся за факт проверки другой. Последнее измерение VPS после
INFRA-LEGACY-01: 8 654 942 208 B свободно. Финальная read-only проверка в этой
задаче: 8 654 729 216 B (около 8,06 GiB); восемь рабочих контейнеров запущены,
семь с Docker healthcheck healthy, proxy без healthcheck запущен. Keeper,
Disk Guard и backup timers active. Проверка не выполняла никаких host mutations.

## Реализация

- Существующий BackupPull расширен optional hook, без установки на ПК. При hook
  существующие локальные копии сохраняются. Disabled profile отказывает загрузке.
- Шифрование rclone crypt, encrypted config + DPAPI на ПК, проверка binary pin,
  private ACL, scope drive.file и private root metadata. Нет operational key/token.
- Исходные SHA, строгий fixed allowlist, immutable адресованные объекты, commit
  манифеста последним, расшифрованный полный read-back. Повторный цикл не создаёт
  upload без необходимости; локальное удаление не распространяется в облако.
- Блокировки, атомарные checkpoint, bounded retry, quota preflight. Частичный
  upload не считается успехом. Возобновление между циклами идёт по целым объектам,
  а не гарантированно с последнего байта большого файла.
- Root-local receiver и signed receipt outbox готовы к отдельному подключению.
  Fresh nonce, real OpenSSH Ed25519 verification, replay/response-loss/expiry
  проверены. Keeper отображает независимые copy states через прежний канал.
- SSH-транспорт квитанций ещё не подключён, CLI честно сообщает NOT_YET_DELIVERED.
  Нельзя включить receiptTransportEnabled=true в текущем профиле. Установка
  receiver/Keeper и разрешение нового транспорта — отдельный контролируемый шаг.

## Проверки

| Проверка | Результат |
|---|---|
| Windows offsite unit/integration | 29 PASS |
| Linux offhost, включая старый exporter | 37 PASS |
| Linux Keeper, включая старые регрессии | 16 PASS |
| Windows PowerShell 5.1 parser + существующий BackupPull suite | PASS |
| Реальный rclone 1.76.0 crypt, только synthetic local backend | PASS |
| Шифрование имён/данных, обратные SHA семи файлов | PASS |
| Повторный локальный crypt цикл | 0 дополнительных uploads |
| Изменение ciphertext | MAC corruption отклонена |
| Изолированный PostgreSQL 17.11 + media restore | PASS |
| Источник перед восстановлением | source PG container удалён, прежний PC path недоступен |
| DB/media | 1 story, 2 pages, 0 unvalidated constraints; 2 media SHA/ссылки совпали |
| Сеть/host mounts/drill app | none / 0 / не запускалось |
| Утечки exception-секретов в state/уведомлениях | отдельные тесты PASS |
| Реальный Drive, privacy/quota/OAuth refresh, cloud restore | НЕ ПРОВЕРЕНО |
| Установка/доставка квитанций в действующий Keeper | НЕ ВКЛЮЧЕНО |

Локальные crypt/PG тесты используют настоящий rclone и disposable credentials,
которые удалены с собственными synthetic fixtures. Это не доказательство
доступности Google или восстановления production backup из Google.
Typecheck/ESLint/Next build к host Python/PowerShell изменениям не применялись
локально; изменения приложения отсутствуют. Обязательные CI не отключаются.

Воспроизводимые команды из корня checkout:

```powershell
python -m unittest discover -s deploy/offhost -p test_offsite.py -v
powershell.exe -NoProfile -File deploy/offhost/Test-WindowsPull.ps1
python deploy/offhost/check_local_crypt.py --rclone-exe C:\QA\rclone.exe --proof C:\QA\crypt-proof.json
python deploy/offhost/check_local_restore.py --rclone-exe C:\QA\rclone.exe --proof C:\QA\pg-proof.json
```

На Linux: unittest discover offhost `test*.py` и keeper `test_keeper.py`.
Для crypt/PG нужны reviewed Windows rclone с зафиксированным digest и уже
имеющийся postgres:17-alpine; скрипт не pull/build и не читает реальные backups.
Действующий CI включает Python offhost suite через `test*.py` и PowerShell 5.1
BackupPull suite. Windows real crypt/PG offsite drill и KeePass SDK drill пока
выполняются отдельно: для них нужен reviewed workflow change, а не формальный skip.

## Продолжение: Recovery Kit и планы внедрения

Подготовлены owner-only GUI `New-RecoveryKit.ps1`, KeePass SDK core и synthetic
`Test-RecoveryKit.ps1`. Проверен KeePass 2.62 Portable: официальный ZIP SHA-256 и
Valid Authenticode. Рабочая operational база ещё не создана: мастер-пароль вводит
сам владелец, затем подтверждает независимое сохранение KDBX. Выбран KeePass,
дополнительная USB-копия будет отдельным шагом. GUI construction и PowerShell 5.1
parser PASS; Windows UTF-8 BOM задан для корректного русского текста. Полный
Linux offhost suite повторно 37 PASS, Windows offsite 29 PASS. Предложенная
будущая policy: 24 Linux regression tests PASS без skips и extra negative matrix
PASS, действующая policy не изменена. Повторный VPS read-only status: 8 контейнеров
работают, timers active, свободно 8 646 176 768 B (около 8,05 GiB).

Synthetic KDBX4/Argon2id roundtrip PASS: правильный/неправильный пароль,
запрет overwrite, отсутствие plaintext secrets в файле, открытие копии после
удаления исходного synthetic KDBX без DPAPI. Это не подтверждает сохранность
реального Kit и не заменяет проверку на другом компьютере.

Планы: `docs/infra-offsite/RECOVERY_KIT_OWNER_RU.md`,
`RECEIPT_TRANSPORT_PLAN_RU.md`, `HOST_ONLY_INTEGRATION_PLAN_RU.md`.
Host-only patch подготовлен **как неприменённое предложение**; текущая policy и
build context не изменены. Применение только со следующим отдельно разрешённым
продуктовым релизом. SSH-транспорт/receiver/Keeper installation требуют отдельного
согласования. Google preflight и реальный cloud restore всё ещё НЕ ВЫПОЛНЕНЫ.

## Внедрение и оставшиеся действия

Исходники находятся в отдельной feature worktree. Ни одного host-файла не
установлено; VPS, BackupPull task, Retention v2, SSH, сеть и соседние проекты
в этой задаче не менялись. Deployed SHA приложения не обновлялся.

Новые deploy/offhost пути не входят в строгий source-only allowlist и находятся
в application build context: текущий результат классификации UNKNOWN/full.
Merge с автоматическим release запрещён до отдельного согласования. Нужен
reviewed план точного allowlist/context разделения с полным bootstrap либо
следующий отдельно разрешённый product release. Самоосвобождение классификатора
и manual skip не предлагаются. Draft PR допустим, merge пока нет.

Следующий этап этой же задачи: выбор независимого recovery key storage → отдельное
разрешение OAuth/реальной загрузки → owner auth → фактическая quota/privacy проверка
→ первый seed/read-back → реальный cloud restore без VPS → согласованная установка
hook и ограниченного receipt transport → проверки Keeper/планировщика.
Инструкции: [OFFSITE_RUNBOOK_RU.md](OFFSITE_RUNBOOK_RU.md).

## Рекомендации INFRA-BACKUP-02, без реализации

После успешного cloud restore рассмотреть дневные/недельные/месячные поколения,
отдельное подтверждение облачного pruning, независимый монитор stale ПК и ещё
одну recovery copy ключей. Измерить реальную chunk-дедупликацию прежде миграции
на restic. Только затем оценивать сокращение локальных копий: текущая потенциальная
экономия production set ~2,54 GB, но **удаление сейчас не разрешено**. Исторические
архивы отдельно сохраняются. Прямой VPS upload требует отдельного решения по
постоянным токенам/ключам или внешнему broker и сейчас не реализуется.


### 2026-12-04 — повторная проверка восстановленного Kit

Владелец подтвердил происхождение копии из Telegram. Убрана проверка по имени
локального каталога: путь не доказывает происхождение KDBX. Требования сохранённых
folder IDs, сверки OAuth client, неизменности KDBX и чистого config сохранены.
Добавлены фиксированные категории ошибок файлов/доступа/SDK без вывода текста
исключений или секретов. Причина реального LOCAL_CHECK_FAILED пока не установлена.
Синтетический SDK roundtrip теперь проверяет RequireFolderIds после заполнения
метаданных; тесты SDK, санитизации ошибок и Windows Pull/PS5 parser прошли.
Повторная интерактивная проверка владельцем ещё требуется; uploads OFF.


### 2026-12-04 — clean config PASS и исправление совместимости refresh

Владелец подтвердил финальное окно clean config PASS. Публичный preflight
фиксирует SAME_PC fresh config из восстановленного Telegram Kit, старые config
и DPAPI не читались; folder IDs/client fingerprint совпали. Физический второй ПК
не проверялся, ограниченная замена согласована владельцем. Все 30 production
backups и семь архивов повторно rehash: 4 332 013 716 байт. Квота до загрузки:
16 105 986 630 байт свободно.

Первая попытка загрузки остановлена ДО отправки payload: штатный OAuth refresh
rclone записал перед encrypted marker комментарий. Конфигурация осталась
зашифрованной (plaintext section отсутствует), но строгий startswith отвергал
родной формат. Новый ограниченный parser проверяет первую непустую строку без
комментариев; plaintext section перед marker и неизвестная версия отвергаются.
Основание: upstream rclone v1.76.0 fs/config/crypt.go (Decrypt/Encrypt).
Также state directory на Windows наследует уже проверенную private ACL вместо
Python 3.13 mode0700 с OWNER RIGHTS, который прежний validator отвергал. Для
двух текущих локальных state directories OWNER RIGHTS заменён явным SID владельца;
SYSTEM/admin права сохранены, более широкий доступ не выдавался. VPS не менялся.
11 owner connection и 29 offsite tests PASS; реальный synthetic rclone/DPAPI
interop PASS. Нужен свежий CI нового SHA перед повторной разрешённой загрузкой.


### 2026-12-04 — INFRA-OFFSITE-01-RECEIPTS, реализация для отдельной приёмки

Подготовлены literal SSH receipt, root wrapper/no-argument sudoers, strict JSON,
Ed25519 namespace/pin, latest backup+manifest binding, nonce/cooldown/replay/ACK,
20/min persistent admission, 10s deadline, bounded audit/slots/scratch и fsync.
Подписанная ошибка имеет failedAt, не новую verifiedAt. PC client/default OFF
проверяет данные заново после nonce и не зависит от Drive для PC receipt.
Keeper показывает отдельные VPS/PC/Drive статусы и конкретный backup.

Подготовлены OFF-only transactional installer, exact bundle builder и rollback.
Тестовые root/sudo/visudo, concurrency, slow input, actual Ed25519/memfd, restart
контейнера, OFF install и rollback выполнены исключительно в локальном disposable
контейнере без production данных/сети. Read-only baseline VPS снята отдельно.
Windows полный discovery старого test_exporter не поддерживается (POSIX pwd);
Windows проверяются PS5.1 и portable receipt suites, POSIX полностью в Linux.
Тесты не отключались ради SUCCESS.

На VPS ничего не установлено и SSH не изменён. Текущий PC runtime e02f16b и
автоматический Google Drive backup включены без изменений. Classifier/context
patch не применялся, merge/deployment не выполнялся. Полная спецификация и
порядок отдельной приёмки: docs/infra-offsite/RECEIPTS_IMPLEMENTATION_RU.md.
