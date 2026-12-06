# READER-MVP-INTEGRATION-01 — локальная интеграция

## Запуск и граница безопасности

Это Next.js Dracoteka с существующими AppShell, темами, login/session/RBAC,
catalog advisory lock и библиотекой пользователя. Не отдельное приложение.
Самостоятельный HTML-прототип tools/reader-local не является новой читалкой.

Feature flag `READER_MVP_ENABLED` по умолчанию отсутствует/выключен.
Для локального запуска: `READER_MVP_ENABLED=true`, `READER_STORAGE=local-test-db`,
`DATABASE_URL` указывает **только** на `127.0.0.1:55618/reader_integration`.
Local adapter отказывается от любого другого host/port/database. Настоящего
S3/Timeweb/production credentials здесь нет. Рабочие БД не подключаются.

Из корня worktree:

1. Использовать отдельный Docker container `dracoteka-reader-integration-db`
   (postgres:17-alpine из существующего локального image store), порт только
   127.0.0.1:55618, база reader_integration, user reader_test. Не использовать
   существующий comic-diary-db и его тома. Fixture password — исключительно
   локальный тестовый, не reuse для рабочих проектов.
2. Задать явный DATABASE_URL и выполнить `node scripts/reader-local-setup.mjs`.
   Guard проверяет точный disposable target до migrate. Он создаёт также
   **test-only** reader_test_assets с bytea; этой таблицы нет в drizzle migration.
3. `npm run dev -- --hostname 127.0.0.1 --port 3118` с flag/storage выше.
   `/read/<comicId>` — чтение; `/admin/reader` — список WHOLE; admin catalog
   содержит ссылку в этот раздел только при флаге и ADMIN permission.
4. `npx tsx scripts/reader-local-accounts.ts` готовит локальные тестовые accounts
   обычным password hasher Dracoteka. Доступ сохраняется только в ignored
   `.qa/reader-integration/LOCAL_ACCESS.txt`; не включать его в Git или отчёты.

## Модель, схема и публикация

0058 добавляет editions, pages, upload_sessions, cursors, progress,
idempotent event receipts и nullable published pointer. 0059 добавляет
progress bound trigger. Исторические SQL migrations не редактировались.
Есть FK work→edition, page→edition, cursor→page той же edition; уникальные
позиции deferred для транзакционной перестановки. Published page trigger
запрещает изменение/удаление страниц. Все mutations сериализуются edition lock,
publication использует existing catalog advisory lock и settings row lock.

Новая схема применена только к отдельной тестовой PostgreSQL17.11.
Повтор миграции и все записанные SQL SHA проверяются отдельно. На Windows
0058 случайно получил CRLF после локальной подготовки; проверка обнаружила
drift. Возвращены исходные LF **этого нового файла**, без изменения DB hashes
или исторических migrations. После этого полная проверка hashes PASS.

WHOLE включается для произведения явной подтверждаемой публикацией всех READY
страниц. Stable UUID не зависит от позиции. Ordered manifest фиксирует версии
и SHA; повтор create/finalize/publish не создаёт вторую операцию. Снятие с
публикации переводит edition в RETIRED и очищает pointer только если он текущий,
не удаляя страницы или uploads. Замена уже READY файла требует нового draft.

SINGLE/MULTI не преобразуются; внешний источник и V1 progress сохраняются.
Internal card использует новый progress и cursor, существующие сцены порогов
и обложку; external source остаётся доступен. Для произведений без pointer
работает прежний WholeStory. Прежний PR69 app проверен на расширенной схеме:
library/card/account/readiness и V1 progress mutation работают независимо.
Это runtime compatibility test, не подтверждение Retention/schema receipt
совместимости P/R для будущего релиза. Новые migrations не входят в PR69.

## Cursor, progress и queue

Cursor — page UUID + относительное положение + mode. Continue использует его,
а не completed+1. Progress растёт только по последовательным boundary signals
top+bottom+≥1s видимости. Это сигнал просмотра, не доказательство внимания.
Jump в конец не заполняет пропуски; MARK_ALL и RESET остаются явными.

Наблюдение ~1Hz, доставка ~1,2s, неизменившиеся cursor не создают событие,
unsent cursor coalesced. Active queue ≤256 **включая inflight**. Ключ содержит
userId и comicId; очередь закреплена за edition. Inflight payload/revision/eventId
сохраняются до отправки и не меняются при lost ACK retry. Сервер хранит ACK и
проверяет payload SHA; повтор не применяется второй раз. CAS конфликт/новая
edition приостанавливает доставку; не происходит автоматического rebase.

Reload использует неподтверждённый cursor той же edition. RESET очищает epoch/
наблюдения, возвращает UI к началу; RESET inflight тоже переживает reload.
Storage write failure не становится «Сохранено». Некорректная persisted queue
не перезаписывается и не запускается. Одна held snapshot хранится отдельно;
её замена требует явного подтверждения, без бесконечных timestamp-копий.
Preview не читает/не сбрасывает published queue и не пишет cursor/progress.
Без записи в существующую библиотеку reading доступен, сохранение не выполняется;
сервер заново проверяет library membership на каждое событие.

## Реальные изображения и границы

JPEG/PNG/WebP bytes хранятся test adapter в отдельной БД. Генератор QA создаёт
собственные raster fixtures разных размеров/пропорций, без SVG/чужих материалов.
Файл ≤12MiB, pixels ≤12MP, без animation; проверяется реальный format и полный
sharp decode. SHA/length сверяются с исходными bytes в end-to-end проверке.
На процесс — 1 decode и очередь максимум 2, timeout native decode 5s,
body idle timeout 10s; до read buffer admission выполняется role check.
Work quota ≤512MiB, до 500 страниц. Параллельные workers умножают лимит:
общий production RAM/CPU budget пока не утверждён.

DOM window ≤3 images, следующая часть ленты подхватывается у нижней границы;
aspect ratio известен, последующие img lazy. Authenticated изображения
отдаются через Next Image **unoptimized**: optimizer не должен терять session.
Mode/zoom/resize сохраняют cursor; fullscreen API имеет immersion fallback.
Site mobile navigation скрыта только в reader route, чтобы не перекрывать страницы.

Ограничения до production: реальный S3 adapter/IAM/VersionId/budget/RU-UA tests,
независимое резервирование страниц, server ACK retention policy и rate budget,
физические мобильные устройства/iOS fullscreen, многочасовой memory soak,
дальнейшая эргономика 500-page editor. Test-only diagnostics доступны лишь
ADMIN + development + loopback disposable adapter. Это не общая media platform.

## Проверки

- `npx tsx --test src/modules/reader/queue.test.ts scripts/reader-feature-unit.ts`
- `node --test tools/reader-local/core.test.mjs` (принятое portable ядро)
- `node scripts/reader-integration-qa.cjs` (создаёт real-image QA work)
- `node scripts/reader-advanced-qa.cjs` (100/500 uploads, races, durable queue,
  storage failure, 120-page memory probe; может занять несколько минут)
- `node scripts/reader-regression-qa.cjs` (preview queue, RESET, DB integrity,
  publication/finalize race и предыдущий app на 3120 с той же test DB)
- `node scripts/reader-integrity-qa.cjs` (migration hashes, layouts, retirement,
  library rights)
- `node scripts/reader-ui-navigation-qa.cjs` (обычный login, keyboard,
  fullscreen/immersion, mode/orientation, real card, 390/1440)

Harness использует локальный bundled Playwright/Edge; пути следует параметризовать
для другой машины. QA accounts/data — только disposable DB. Полный hosted CI
не запускался; deploy/merge не выполнялись. RELEASE HOLD и OWNER_KEY_COPY_PENDING
сохраняются; PR69, PR65/66/68 и VPS не изменяются этой веткой.
