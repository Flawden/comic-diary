# G4 — закрытая production-подготовка, checkpoint 21 декабря 2026

Исторический STOP checkpoint. После отдельного разрешения владельца403 закрыт;
текущий сводный статус и новые доказательства — [G4 production readiness](G4-PRODUCTION-READINESS.md).
Нижеследующий текст сохранён как история, не текущий блокер.

**STOP: полный production readiness не подтверждён. RELEASE HOLD сохраняется.**
Публичное переключение не начиналось. Причина остановки — реальный POST входа
в закрытом окружении вернул HTTP403 `forbidden_origin`. Дальнейшие изменения
инфраструктуры и резервирования после выявления этого результата не выполнялись.

## Ветка, версия и CI

Чистая локальная ветка `codex/g4-production-infra-20261221` создана от повторно
проверенного master `f39ed4df31533fdd718303a468330c1b2baa8387`. Предыдущая
ops-ветка `codex/g4-production-preparation-20261220` (7a7952e) и продуктовые
worktrees сохранены. Push, PR, merge и GitHub settings не выполнялись.

Продуктовые src/public/drizzle, зависимости, Dockerfile и конфигурация Next
относительно master не изменялись. Точный работающий production остался
`02190952774e1a0cb9c37d66951adcb98c130008`, image
`sha256:59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c`.
Приложение для миграции не пересобиралось; candidate1.0 не затрагивался.

В `.github/workflows/ci.yml` изменены только условия двух jobs:

* release-image publish допускает только push staging; master исключён независимо
  от решения классификатора;
* production deploy имеет буквальное `${{ false }}`. Его не может открыть
  изменение GitHub variable; снятие HOLD требует отдельного review patch.

Имена и тела четырёх required checks сохранены: Verify, Windows backup client,
PostgreSQL release checks, Staging release gate. Branch protections не менялись.
Локальные два policy-теста PASS, включая master/push/PR/manual и значения
классификатора true/false/empty/unknown. Это статическая проверка workflow,
**не доказательство удалённого запуска GitHub Actions**. CI может собирать
тестовый образ в Verify; выпуск release image и deployment master заблокированы.

Открытый интеграционный вопрос: текущий Staging release gate предполагает
продуктовое продвижение из staging, тогда как активные stage/schema63 и
prod/schema58 различаются. Его совместимость с infrastructure-only PR ещё не
подтверждена. Не обходить gate, не подделывать deployment receipts и не считать
локальные policy-тесты разрешением merge. Удалённые проверки потребуют отдельного
разрешения на push/PR. Этот patch не изменяет работающий CI staging.

## Выполненная репетиция

Копия `backup-20261221T001958Z-d7066111` с домашнего ПК передана исключительно
в `/opt/dracoteka-production/backups`. Проверены все семь SHA256 и пять строк
исходного SHA256SUMS. Передано208101159 bytes, время приёма15,193с; sidecar
`.verified.json` не входит в семь основных файлов.

Восстановление — в ранее согласованные **пустые** protected volumes target,
проверены labels, отсутствие контейнеров/предыдущего запуска и authority marker.
Старые production/staging данные, volumes и backups не изменялись.

| Проверка | Результат |
|---|---|
| PostgreSQL |17.11, exact PG17 image18cfe3e… |
| БД |39 таблиц,58 миграций, restore0,466с |
| Медиа |184 файла, все SHA256 совпали, extraction0,977с |
| Старт DB + restore + запуск app |4,631с; **не полный downtime** |
| Constraints / indexes |0 невалидных |
| Sequences |все26 проверены owner read-only; next value выше max |
| Данные |fingerprint всех39 таблиц до/после HTTP session probes совпал |
| Авторизованные HTTP страницы и export |5 восстановленных аккаунтов,15 записей,60 отметок PASS |
| Медиа через HTTP |9 обложек PASS |
| Неавторизованный export |401 PASS |
| Миграционные hashes |runtime probe прошёл сравнение58 SQL с journal точного image |
| Реальный password login |**403 forbidden_origin — STOP** |
| Запись дневника → export → logout |не достигнуты из-за login blocker |
| Браузерные клики / пароль владельца |не проверялись |

Причина двух ранних отказов HTTP probe была в переносе самого harness:
NODE_PATH, проверка имени новой БД и UID чтения media. Они исправлены только
в тестовой обвязке; приложение не менялось. Итоговый session-probe PASS сохранён.
Runtime probe сначала попытался читать sequence миграционного owner и получил
42501. Runtime не получил лишних прав: metadata sequence проверена owner
отдельно, public sequences — runtime. Отказ чтения служебной sequence не
означает необходимости superuser для приложения.

Password probe временно заменял hash только в восстановленной закрытой копии;
исходный hash возвращён через finally при каждом отказе. Cookie/session values,
пароли и строки пользователей не логировались. Тестовые изменения счётчиков
rate limits и sequences могут оставаться **только в закрытой копии**; её данные
никогда нельзя использовать как финальный authoritative cutover dump.

## Runtime и изоляция

App работает UID996:996, read-only filesystem и media, cap_drop ALL,
no-new-privileges; private env-files root-only. DB owner/инициализатор отделён
от production_runtime. У runtime NOSUPERUSER/NOCREATEDB/NOCREATEROLE/
NOREPLICATION/NOBYPASSRLS, public DML и sequences, SELECT миграционной metadata.
CREATE TABLE и CREATE ROLE отклонены42501 в rollback-тестах. Полная совместимость
runtime пока **PARTIAL**, поскольку password/login/write сценарий не завершён.
Рабочий source по-прежнему использует прежнюю роль; его права не менялись.

Network internal=true, published ports отсутствуют. Все mail/import gates false,
RESEND_API_KEY отсутствует; Reader false/storage disabled. Live workers не
включались. Root-private credentials созданы только для closed restore.
Production authority marker отсутствует, оба production timers disabled.
Работающий staging healthy, его image и контейнер сохранены; два его timers enabled.

Снимок ресурсов01:59:53UTC: disk free81273507840 bytes (~75,69GiB),
MemAvailable5178658816 bytes (~4,82GiB). Новая prod app86,25MiB/768MiB,
DB32,93MiB/512MiB; stage app79,14MiB/320MiB, DB42,6MiB/128MiB,
proxy2,66MiB/24MiB. Старые closed rehearsals также оставлены без удаления.
Это idle/HTTP snapshot, **не нагрузочный тест и не доказательство memory plateau**.
Резерв20GiB диска сохраняется, покупки не требуются по текущему снимку.

## Оставшиеся gates и следующий безопасный шаг

1. Локализовать `forbidden_origin` в закрытом request/ingress пути, сохраняя
   production Origin/Host/TLS trust contract. Не отключать origin checks и не
   править приложение. Вероятная необходимость воспроизведения закрытого ingress
   не считается установленной первопричиной. После устранения — password login,
   authenticated write/read/export/logout, cleanup и повтор затронутых тестов.
2. Закрыть infrastructure-only совместимость required Staging release gate.
3. Переиспользовать G3 production adapter/profile/Restic/retry/Telegram/quota,
   провести свежую облачную cold restore и PC delivery. **В этом checkpoint не
   выполнено**; прежние принятые G2 доказательства не подменяют новую G4 проверку.
4. Подготовить независимое сохранение новых recovery-параметров; старый
   подтверждённый Kit и закрытый OWNER_KEY_COPY_PENDING сохраняют свой статус.
   Новые временные closed DB credentials не означают готовый live Recovery Kit.
5. Отдельный production Tunnel, DNS rollback export и handshake ещё впереди.
6. После gates — уточнить downtime по end-to-end повтору. Прежние30–60мин —
   плановый резерв, не обещание и не измеренный результат4,631с.

До снятия STOP нельзя считать подготовку законченной или начинать cutover.
Предварительная остаточная оценка после устранения ingress blocker:6–12ч активной
работы плюс сетевые ожидания, owner checkpoints и удалённые CI; не фиксированный SLA.

## Owner preflight: отдельный Tunnel и rollback record (ещё не выполнять cutover)

После возобновления подготовки: Dashboard Zero Trust → Networks → Tunnels →
Create tunnel → Cloudflared → отдельное имя `dracoteka-production-new-vps`.
Не добавлять публичные hostname/routes, не изменять общий старый Tunnel и stage.
Сохранить новый UUID и название. Connector token вводится только через локальную
форму hidden input → CurrentUser DPAPI; в чат передавать только путь файла,
никаких токенов, команд с token в аргументах или скриншотов credentials.
Скрипт передачи должен проверять production UUID, отдельный root-private token
file и ограниченные права; команда connector читает token из файла.
Проверить authenticated handshake/UUID/restart policy до появления public route.
Новый secret добавить в защищённый Kit, независимо скачать и проверить открытие.

В DNS Dashboard сохранить **Record ID**, Zone ID, exact name/type/content,
proxied/TTL и все settings каждой фактической production записи (apex и www,
если существует). Зафиксировать старый Tunnel UUID, service URL и дополнительные
настройки маршрута, redirect/SSL/Access policies. Read-only export с временным
DNS Read token должен дать HTTP200, success=true, ровно ожидаемые записи и
все mapping checks=true; export+SHA256 независимо сохранить и прочитать обратно.
Stage rollback JSON для production не подходит. Подготовленные stage forms нельзя
запускать для production без проверки/адаптации scope.

## Предварительная последовательность cutover — не разрешение выполнения

C0: все readiness gates PASS, свежие HEAD/SHA/digests/settings, backup/Kit/DNS
rollback, окно и single operator; separate approval на push/PR/merge и live window.

C1: согласованный infrastructure-only merge с буквальным HOLD, подтверждение
нулевых release publish/deploy jobs; заблокировать конкурентные deployment jobs.
Production SSH identity включать только через ограниченный dispatcher; без shell,
Docker socket и unrestricted sudo. GH production secrets/variables изменить
отдельно согласованным набором, исходные значения/keys/hostpins иметь для rollback.

C2: old production write fence на ingress **и остановка всех app/mail/import/
cron/manual writers**. Зафиксировать outbox/queues/lease state, исключить активный
worker. Простого maintenance page недостаточно. Проверить отсутствие write
sessions; при невозможности доказать single writer — STOP.

C3: финальные DB dump + media manifest/checksums под fence, независимое сохранение.
Сохранить target test DB/media; restore только target, exact app+PG17, без
миграций/seed; production data не смешивать со staging/закрытыми тестовыми данными.

C4: закрытая final проверка всей data/migrations/media/sequences/auth. Перенести
session/outbox encryption keys приватно. Workers ещё выключены. При ошибке до
переключения сохранить target для расследования и снять fence только на old.

C5: **STOP для владельца перед DNS/hostname**. Дать точные Dashboard значения
на основании проверенного production mapping; не использовать staging UUID/порт.

C6: после подтверждения owner проверить public TLS/origin/auth/write/read,
target request attribution, невозможность записи на old. Включать mail workers
ровно на одном authoritative узле, сохраняя outbox statuses/идемпотентность и
проверив истёкшие leases. Нельзя повторно импортировать старую очередь поверх
новых отправок; при сомнениях оставить dispatch OFF и STOP.

C7: отдельное принятие production authority и activation timers/Windows profile
после реальной delivery/readback/restore/quota проверки. Forget/prune OFF;
70%/85%, retries/Telegram, PC и Drive независимо. Staging не менять.

Rollback после новых записей: сначала fence+stop workers на **новом** production,
сохранить все новые DB/media/outbox/session данные и точные hashes/images.
Перенести их согласованным обратным restore на сохранённый old runtime, проверить
схему/права/media/auth приватно. Только затем вернуть DNS/old Tunnel и GH settings;
снять fence только old. **DNS-only rollback на устаревшую БД запрещён**.
Если reverse restore не проходит, оба write paths оставить закрытыми и STOP.

C8: минимум7 суток old production сохраняется для rollback после успешного
переключения; удаление данных/volumes/backup требует отдельного разрешения.
Освобождение старого VPS касается только Dracoteka, не DutyLog/MudHelper.
В финальной приёмке owner отзывает временный NOPASSWD и временные API tokens.

Все численные результаты и ограничение авторизации доступны в
`g4-production-closed/*.json`, policy test log рядом. Секретных значений в них нет.
