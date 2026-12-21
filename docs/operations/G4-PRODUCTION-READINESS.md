# G4 — закрытая production-подготовка, итог 21 декабря 2026

**Закрытые технические проверки PASS. Публичный cutover не разрешён и не начат.**
Прежний403 локализован и устранён в тестовом клиенте. RELEASE HOLD остаётся.
Live production остаётся единственным authoritative источником; тестовые БД
нового VPS никогда не использовать для финального переноса.

## Версия, права и Origin

Ветка `codex/g4-production-infra-20261221` от master
`f39ed4df31533fdd718303a468330c1b2baa8387`. Remote master повторно совпал.
Продуктовые файлы, schema, зависимости, Dockerfile и production image не менялись.
Source production healthy: SHA02190952774e1a0cb9c37d66951adcb98c130008,
image59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c.
PostgreSQL17.11, exact image18cfe3e…; Nginx exact8eb04fe… из принятого escrow.
Push/PR/merge/GitHub settings не выполнялись, candidate1.0 не затрагивался.

Диагностика wire headers: Node22.23.5 bundled fetch заменял заданный Host на
127.0.0.1:порт. Origin оставался https://dracoteka.com, поэтому canonical Host
проверка правильно возвращала403. Нативный http.request с правильным Host
проходит. Исправлена только обвязка, Origin/CSRF checks не отключались.

Прямой HTTP и отдельный закрытый TLS/Nginx прогон PASS: реальный password login,
Secure session cookie, account, запись/чтение дневника, export, logout204 и
отклонение отозванной сессии401. Проверены неверный/пустой Origin, неверный Host
и попытка подменить его forwarded headers. На app —403, неверный Host на Nginx —421.
TLS1.3, CA и server name валидированы; чужой CA и другое имя отвергнуты.
Это private rehearsal certificate, не перенос публичного сертификата Cloudflare.

Runtime production_runtime: NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/
NOBYPASSRLS. CREATE TABLE/ROLE отклонены42501; миграционные таблицы read-only,
public DML/sequence grants достаточны для проверенных сценариев. Дополнительных
прав после исходной подготовки не выдавали. Bootstrap/restore administrator
отделён от app runtime. Проверены58 hashes SQL/journal, все26 sequences owner
read-only (из них25 public доступны runtime). Mail workers и Reader выключены.
Реальных отправок писем и live worker тестов не проводили по ограничению владельца.

История ошибочных прогонов сохранена: прежний STOP report не удалён. В новой
обвязке исправлены обработка logout204, кавычки tmpfs и read-only temp paths
Nginx. После аварийного204 прогона исходный password hash и заметка восстановлены
из того же verified dump в отдельной cleanup-БД; live source не использовался.
Последующие успешные прогоны выполняют cleanup через finally. Остаточные тестовые
rate limits/sequence изменения допустимы только в closed copy.

## Восстановление и независимые каналы

| Проверка | Доказательство |
|---|---|
| Verified source backup |backup-20261221T001958Z-d7066111, семь SHA256 |
| Local closed restore |39 таблиц,58 миграций,184 media; constraints/indexes valid |
| Sequences |все26 next values выше max |
| Сохранность данных |39 fingerprints до/после HTTP session probes совпали |
| Source cloud snapshot |78fbf93765217f7b02a46280265a641b5e6a3b0ff8123a789f3563678cee2cbc |
| Cloud-only restore |новые network/volumes/PG17/app, login/write/export/logout PASS |
| Бинарные образы |четыре точных image,74 blobs; полный архив прочитан из Drive и загружен Docker |
| Новый production adapter |manual closed validation backup-20261221T021412Z-f84ed5b0 |
| Доставка на ПК |новая generation, отдельный production profile, семь SHA256 PASS |
| Adapter cloud snapshot |4aa2ff6adc2a72b7abfd3a003465eccf8be3409b1ea2952c7bcf9e99d1987d86 |
| Adapter restore |реальный pg_restore в отдельную чистую БД, все39 fingerprints совпали с его закрытым источником;184 media SHA256 |

Cloud DR не читала старый VPS, домашний ПК или локальный backup cache после
начала restore. Restic --no-cache, полное обратное чтение семи файлов и binaries.
Docker engine уже содержал эти image IDs: **fresh-engine/cache eviction не заявляется**.
Snapshots имеют явные closed/not-authoritative tags; рабочие backup receipts
ими не подменялись. Существующие backups/repos не удалялись, forget/prune OFF.

Измерено: DB0,493с; media1,000с; cloud download/verify124,295с;
restore+runtime probe7,374с; весь исходный cloud rehearsal167,161с, включая
upload26,662с. Adapter upload66,327с, отдельное последовательное readback семи
файлов+restore284,885с. Последний способ медленнее единого restic restore и не
является нижней границей RTO. Для окна планировать30–45мин с резервом до60мин;
это план, не гарантия. Финальный dump/copy/restore и CF/TLS приёмка измеряются в окне.

## Что подготовлено на сервере и ПК

Closed production app/DB/proxy на internal network, **нет published ports**.
App read-only, cap_drop ALL, no-new-privileges, UID996; provider key отсутствует,
worker/import gates false. Nginx private TLS и loopback-Tunnel HTTP contract
проверены без DNS и публичных портов: корректный Host/HTTPS/IP200, HTTP308,
нет visitor IP400, чужой Host421, www→canonical308. CF header берётся только
после точного bridge-gateway peer gate; private TLS не доверяет этому заголовку.

`/opt/dracoteka-production/compose.live.pending.yml` — **неактивный** шаблон.
DB/app не публикуются, proxy только127.0.0.1:18082/18083, app egress отделён
от internal DB network. Worker/dispatch overlays false даже при исходных live
flags. Для запуска требуется отсутствующий activation.approved.env: негативный
config/startup preflight PASS. Его не создавать до согласованного окна.

Source runtime environment приватно прочитано и сохранено root-only на новом
VPS; источник не менялся. Pending environment содержит новые target DB credentials,
прежние session/outbox/provider параметры и Reader OFF, **нигде не активировано**.
Private values не включены в Git/отчёты/аргументы команд. Recovery companion и
encrypted runtime escrow сохраняются отдельным append-only snapshot (receipt рядом).
Старый KDBX/Restic/rclone credentials не менялись; OWNER_KEY_COPY_PENDING не открывается
повторно. Новый production Tunnel token ещё отсутствует и потребует отдельного
добавления в защищённый Kit и независимого подтверждения владельцем.

Recovery companion core20bf8b56ec43db7991de7a8d0ada981bdd6fee93 независимо
сохранён на ПК и в production snapshot
14ed2bd2279aefb80e2d1964d59463bc1c815b9588fb4aacb6d56548a16b8144.
Обратно прочитаны59 ZIP members,4 private runtime files (только внутри
зашифрованного репозитория) и3 config files; все hashes совпали. В ZIP credentials
нет. Receipt: g4-production-closed/companion-readback.json. Companion фиксирует
core checkpoint; более поздние quota/closure receipts добавлены в этот отчёт.

Production backup adapter и cloud worker отказывают до authority marker; реальные
negative checks PASS. V1 producer/Restic/rclone/G3 notify/quota/retry переиспользованы.
Active staging producer/tools не редактировались. Подготовлены production-only
systemd drop-ins, **ещё не установлены**; до включения timer их обязательно
применить в отдельном activation checkpoint. Иначе остался бы прежний G1 contract.

Оба production timers disabled. Новая Windows production task не зарегистрирована;
сохранён disabled XML template. Отдельный профиль остаётся rehearsal-validation-only.
Launcher/событийный retry G3 перенесены с заменой только scope:15мин/3 общих
повтора, durable state/lock/IgnoreNew, только точный task nonzero Event201,
logon catch-up. Boundary/persistence/common-limit tests PASS. Запуск реальной
production task и её календарный цикл — после authority/активации, не имитировались.
Legacy ComicDiary-BackupPull и staging task не менялись.

План existing server calendars: producer00:15/12:15UTC, cloud00:45/12:45UTC
с hourly retry/boot catch-up. Windows04:00/16:00 local + logon/event. Ничего
из production schedules не активировано. Перед активацией проверить отсутствие
конкуренции с текущими jobs и поставить окончательные offset без изменения staging.

Квота при threshold tests61,2% от15GiB; после дополнительной adapter generation
повторная проверка62,49%, free6040776159 bytes (final-activation-quota.json);
порог70/85, минимум2GiB reserve + объём нового backup. Два TEST Telegram сообщения
доставлены после controlled failure/durable retry; существующий канал Dracoteka.
Worst case ~0,4GiB/сутки production без dedup: несколько суток до70%, примерно
8–9суток до reserve при неизменной остальной квоте. Реальный рост обычно меньше,
но это не обещание: учитывать весь Google account. Переезд на Nikita2TB остаётся
в ROADMAP; старое хранилище сохранять до проверки переноса/restore/snapshots.

Ресурсы02:30UTC: free79328944128 bytes (~73,88GiB), MemAvailable4968284160
(~4,63GiB), включая новые cloud/cleanup rehearsals. Prod app89,86MiB, DB50,6MiB,
proxy2,8MiB; stage app79,32MiB/DB44,69MiB/proxy2,66MiB. Production configured
лимит768+512+32MiB, CPU1+0,75+0,25; stage лимиты320+128+24MiB.
20GiB disk reserve сохранён. Это измерение restore/HTTP/idle, не soak/нагрузочный SLA.
Staging healthy, image/container сохранены; DutyLog/MudHelper не затрагивались.

После фиксации DR доказательств остановлены только шесть проверенных старых
closed rehearsal app/DB containers (G1 и G4 cloud), без удаления volumes/backups.
Текущий production closed app/DB/proxy оставлены для приёмки; actual staging
ID/health сохранены. MemAvailable после освобождения5248909312 bytes (~4,89GiB).
Это исключает конкуренцию лимитов старых rehearsals с будущим рабочим budget;
остаточный budget prod+stage около1,75GiB, плюс backup worker/ОС/запас.

## CI gate и необходимые согласования

Required checks и branch protections не менялись. В том же **Staging release gate**
добавлен отдельный проверяемый режим G4_HELD_INFRASTRUCTURE_ONLY, не фиктивный
staged product release. Условия: точный basef39ed4d, exact branch/repository,
полный diff только в разрешённых infra/docs paths, отсутствие symlink/submodule
changes, и **точное равенство workflow ограниченному patch от trusted base**.
Обычная staged promotion остаётся прежней. Любой product/другой workflow, fork,
смена base или снятие HOLD отклоняется. Master publish исключён, deploy literal false.
Шесть локальных policy tests PASS; после commit дополнительно проверен реальный tree.
Не писались GitHub deployment records/receipts и не использовался production SSH key.

**Удалённые required checks пока НЕ выполнены для этого SHA**: необходимо отдельное
разрешение push/PR, затем все четыре настоящих required checks. Никакого bypass,
force push или ослабления protections. Review должен отдельно принять новый
узкий infrastructure acceptance mode; локальный PASS не разрешает merge.

Для следующего этапа владельцу нужны:

1. Разрешение push этой ветки и Draft PR только в master, без merge; удалённые
   Verify/Windows backup client/PostgreSQL release checks/Staging release gate.
2. Отдельный production Tunnel: выполнить [инструкцию](G4-PRODUCTION-CLOUDFLARE.md),
   передать только UUID и путь DPAPI, подтвердить independent token/Kit copy.
3. Production DNS rollback export/Record IDs, route/service/settings, www mapping,
   независимое сохранение JSON+SHA256. Никаких переключений сейчас.
4. Отдельная приёмка runbook и разрешение live window/GitHub5 parameters/source
   fence/final transfer. Перед DNS — обязательная остановка для владельца.
5. Backup authority/timers/Windows activation — отдельный checkpoint после live
   приёмки. Не заявлять production RPO≤24ч до рабочих календарных доказательств.

Оставшиеся gates относятся к согласованиям/remote CI/account-side preflight и
самому live window; прежний403 закрыт. Итоговый [cutover/rollback runbook](G4-PRODUCTION-CUTOVER.md)
сохраняет минимум7 суток old production. Удаление — отдельное разрешение; затем
владелец отзывает временный NOPASSWD и временные tokens. RELEASE HOLD сохраняется.
