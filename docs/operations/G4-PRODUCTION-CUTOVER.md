# Production cutover/rollback — G4 runbook для отдельного согласования

**НЕ ВЫПОЛНЯТЬ без live-window approval. RELEASE HOLD.** Рабочие данные — только
старый production, не G4 copy и не staging. Точная версия0219095/image59ee…/PG17,
schema58 сохраняется. Ни миграций, ни seed, ни rebuild, ни candidate1.0.

## C0 — заполненные входы и STOP conditions

Нужны: accepted infra SHA и четыре remote required checks; reviewed merge;
new production Tunnel UUID/token/handshake; production DNS rollback JSON/hash/IDs;
protected old/new SSH keys/known_hosts/5 GitHub values; runtime/crypto/backup Kit;
окно, оператор и подтверждённый запас времени/диска. Пустое или изменившееся
значение — STOP. Сейчас UUID/DNS/account preflight и remote CI ещё впереди.

Проверить live SHA/image/schema и source DB/media identity; target stage healthy;
резерв20GiB и достаточная RAM. При новом SHA/base/schema/image или ошибке checks
не продолжать по старому acceptance. Сохранить receipts обоих хостов с UTC.

## C1 — CI и deployment locks

После отдельного разрешения merge инфраструктурного PR: подтвердить literal
HOLD и отсутствие production Publish/Deploy jobs. Product promotion bypass не
использовать. Заблокировать конкурентные jobs/operators на всё окно.
Пять production parameters — только после отдельного approval:
DEPLOY_HOST, DEPLOY_PORT, DEPLOY_USER, DEPLOY_SSH_PRIVATE_KEY, DEPLOY_KNOWN_HOSTS.
Значения не печатать; gh secret set только из protected stdin/file, variables
через structured input, host keys pinned. PRODUCTION_BASE_URL не менять.
Все старые private values/identity уже нужны для rollback; GitHub secrets нельзя
прочитать обратно. Production deploy остаётся HOLD; общий shell/docker socket/
unrestricted sudo deploy identity не предоставлять. Staging parameters не менять.

## C2 — устойчивый source write fence

Зафиксировать source restart policies, production systemd/timers и их исходные
состояния в private rollback bundle. Read-only inventory обнаружил scoped backup,
keeper, disk-guard timers; crontab executable отсутствует. Это не доказательство
отсутствия любого ручного writer: freeze всех операторов обязателен.
Не останавливать shared cloudflared/host Docker/NGINX и соседние приложения.

1. Production-only maintenance/write fence на старом ingress, сохранение его
   исходного файла/hash. Отдельно учесть API/import/admin и mail workers.
2. Отключить только проверенные production auto-start/deployment paths на время
   окна; сохранить состояния. Не затрагивать stage guard/DutyLog/MudHelper.
3. Сохранить restart policy exact containers, выполнить только для них
   `docker update --restart=no comic-diary-app-1 comic-diary-db-1`.
4. Quiesce mail: сохранить outbox counts/statuses/idempotency/leases, дождаться
   отсутствия in-flight отправок. При неопределённом provider результате — STOP
   и reconciliation; не объявлять письмо unsent и не генерировать новый ключ.
5. Gracefully остановить `comic-diary-app-1`; подтвердить отсутствие его процесса,
   иных production writers и активных write transactions. Доступ root freeze.

## C3 — финальная согласованная копия и durable single writer

Под fence выполнить pg_dump custom/no-owner/no-acl и media archive, manifest,
SHA256 всех файлов, сохранить source proof/image/PG/schema/time и независимую
копию на ПК/Drive. Не повторять старую closed generation. Сверить ссылки БД/media,
все archive members/hashes и завершение dump. Не удалять старые поколения.

После успешной копии остановить **только** `comic-diary-db-1`, проверить stopped
и restart=no. Это физически закрывает writer на source до открытия target;
maintenance page и default_transaction_read_only для superuser недостаточны.
Source automation не должна поднимать контейнеры после reboot. Если такую
гарантию подтвердить нельзя, target не открывать — STOP.

## C4 — target-only final restore

Сохранить текущие target test DB/media/конфиги в отдельный preserved bundle.
Остановить только dracoteka-production app/proxy; рабочий staging не трогать.
Restore свежей final copy в target production DB через bootstrap owner, без
owner/ACL/migrations/seed; для существующей БД использовать согласованный
target-only clean/single-transaction путь после preservation. Медиа не смешивать
со старыми тестовыми: сохранить их отдельно и восстановить точный manifest.

Повторно применить runtime grants после пересоздания объектов: CONNECT database,
USAGE public/drizzle, SELECT/INSERT/UPDATE/DELETE public tables, USAGE/SELECT public
sequences, SELECT drizzle tables; runtime остаётся NOSUPERUSER/NOCREATEDB/
NOCREATEROLE/NOREPLICATION/NOBYPASSRLS. REVOKE CREATE public FROM PUBLIC.
Не копировать superuser source в app runtime. Проверить39 tables/58 migration
hashes, source/final fingerprints, constraints/indexes/sequences, media refs/hashes.

Сохранить прежние session/outbox keys, заменить только target DB credentials.
Mail worker/dispatch overlays и Reader OFF. Подписанный root-only
activation.approved.env создаётся только теперь; production authority marker
пока не нужен для app и пока не создаётся. Pending Compose становится отдельно
проверенным active compose.yml; egress только app, DB internal, proxy loopback.
Проверить private TLS/login/write/read/export/logout и отсутствие source writer.
Синтетические проверки выполнять в отдельном validation account/transaction с
cleanup; не менять password реального владельца в authoritative final DB.

## C5 — обязательная остановка перед Cloudflare

Показать владельцу exact old/new UUID, service18082, apex/www mapping/Record IDs,
proxied/TTL/settings и rollback paths. **Остановиться, получить подтверждение
ручного переключения владельцем.** Не редактировать public route автоматически.
Старый общий Tunnel и его соседние маршруты не менять; старые prod routes сохранить.

## C6 — public acceptance и mail

После owner switch: TLS/redirect/origin/Host, login/read/write/export/logout,
media и provenance запросов на новый VPS. Проверить source app/DB stopped,
отсутствие параллельной записи и точную схему/image. Reader OFF.
Проверить пользовательскую запись после повторного входа. На отклонении — STOP,
оставить write fence; не делать DNS-only rollback на старые данные.

Mail включать отдельно только на единственном подтверждённом writer: provider
config/keys прежние, outbox IDs/idempotency/statuses/lease state из final dump.
Source остаётся остановленным. Не replay SENT/UNKNOWN записи, не переиздавать
tokens/idempotency keys; неоднозначный provider state требует reconciliation.
Сохранение keys проверено приватно; реальной отправки в G4 не было.

## C7 — отдельная backup activation

После approval создать production authority binding (kind/hostMachineId/project/
exact image), обновить private PC exporter root с pc-validation на production
с authorityAccepted=true и Windows sourceMode authoritative. Не выдавать G4
closed backup за рабочую. Установить подготовленные producer/cloud service
drop-ins, проверить effective ExecStart/authority fence до enable.

Первая working generation → независимые ПК и Drive → SHA readback → реальный
isolated restore. После принятия включить только production timers и новую
production task. XML изначально disabled, профиль/SSH key production отдельные;
15мин/3 общих retry, no duplicate instances. Stage jobs и legacy task не менять.
Убедиться в calendar slots/offset и quota70/85, durable alerts/retry, reserve,
forget/prune OFF. Подтвердить первый календарный цикл; RPO≤24ч не заявлять заранее.

## R — rollback с новыми записями

До target write: source app/DB/ingress можно вернуть только после подтверждения
отсутствия target writes и сохранения всех артефактов. Восстановить старые GH
values/hostpins из private bundle при необходимости; HOLD не снимать.

После target write: fence нового ingress → stop/quiesce workers/app → сохранить
**всю новую** DB/media/outbox/session историю в новую verified generation →
остановить новый DB с restart=no. Только затем поднимать source DB в maintenance
для reverse restore текущих target данных (PG17/schema58/exact original image).
Сохранить старые source данные перед overwrite, не удалять backup. При reverse
restore работать через source owner/роль, --no-owner/--no-acl; проверить grants,
fingerprints, media/sequences/auth приватно, workers OFF.

После reverse acceptance владелец возвращает DNS record содержимое из export и
прежний маршрут; вернуть GH settings/credentials и исходные restart policies
только на выбранном writer. Fence убрать только на source; target остаётся
остановленным. Если reverse restore/данные/provider reconciliation не подтверждены,
оба write paths закрыты, STOP. Ни одна запись после переключения не выбрасывается.

## C8 — наблюдение и завершение

Минимум7 суток сохранять old production после успешного cutover, все backups и
rollback credentials. Удаление/освобождение старых ресурсов — отдельное owner
разрешение после проверки новых backups/DR и периода отката, только Dracoteka.
Legacy PC task retirement тоже согласовать отдельно. Staging/DutyLog/MudHelper
не затрагивать. Owner отзывает временный NOPASSWD/временные API tokens в финальной
приёмке; рабочий connector token сохраняется. RELEASE HOLD остаётся отдельным
решением и не снимается фактом миграции.
