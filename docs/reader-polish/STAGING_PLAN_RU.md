# READER-POLISH-01: staging-only кандидат и приёмка

Владелец выбрал существующую stage.dracoteka.com. Домашний LAN, Firewall, публичные туннели и port forwarding не используются. Physical Android acceptance выполняется после отдельно разрешённой выкладки; текущая разработка локальная. Production RELEASE HOLD и OWNER_KEY_COPY_PENDING сохраняются.

## Состав

Кандидат включает принятый PR69 (24c3c40c5f73ed2d1f641fa0e7ebd9292a02370f) как предка, принятые READER-MVP/EXPERIENCE и текущую polish-доводку. Не cherry-pick PR67 отдельно. Не включать PR65/66/68 и не мержить их. Сохранены классификатор, CI, branch protection и release gates. Это application/full diff, не source-only обход.

В app image уже есть публичная иллюстрация Dracoteka размером 250986 bytes. Staging fixture adapter читает только её, не произвольные пути и не файлы пользователя. Fixture — 20 ссылок на тот же immutable object и собственные стабильные page UUID. Metadata, cursor и progress — в существующей изолированной synthetic staging DB; содержимое страниц не помещается в PostgreSQL. bytea test table не создаётся. Upload API в этом режиме запрещён. Это ограниченный QA-набор, не долговременное хранилище произведений.

Новые параметры Compose по умолчанию OFF: STAGE_READER_MVP_ENABLED=false, STAGE_READER_STORAGE=disabled. Для приёмки после разрешения — true / staging-fixture. Адаптер требует NODE_ENV=production, COMIC_DIARY_DEPLOYMENT_ENV=staging и точную существующую staging DB identity (comic_stage@db:5432/comic_diary_stage). В production включить его нельзя. Никаких параметров manager/probe/thresholds не ослабляется.

## Read-only preflight и допуск

На 6 декабря: 8/8 running, healthchecks healthy; staging rollback 1/1; locks свободны; PostgreSQL 17.11 доступен; RAM available около 958 MiB; диск 8.242 GiB. Последний локальный backup backup-20261206T001540Z-451e717c прошёл полную проверку. Keeper PC/cloud UNKNOWN: квитанции для другого backup. Это не переименовывается в VERIFIED. Текущий общий вердикт HOLD.

Staging-only пиковый бюджет: один image, запас роста 25% от крупнейшего наблюдаемого 1005651209 B, плюс такой же compressed/extraction резерв, два дневных backup поколения, 256 MiB для stage dump/миграций, 512 MiB logs/writable/timing, 16 MiB fixture metadata. Общий дополнительный пик около 3.49 GiB; расчётный остаток около 4.75 GiB. Это модель, не измерение будущего image. Ни удаления, ни общие layers не засчитываются как экономия. Production pull/deploy не включён в расчёт и не разрешён.

Условия GO: текущие внешние подтверждения backup, успешный полный CI точного RC, digest/provenance опубликованного будущего staging image и совместимость rollback с additive 0058–0060 схемой. Старый staging app не использует reader-only поля и должен быть проверен на расширенной схеме в isolated restore. После разрешения ещё раз проверить точный размер image, свободное место и RAM в реальном окне. Отсутствие двух production rollback не выдаётся за отдельный staging gate: проверяется staging 1/1 по действующей политике.

## Порядок будущей публикации — только после разрешения владельца

1. Предъявить полный diff origin/staging→точный RC и результаты CI. Не менять PR69 и не терять его UX. Выполнить штатный PR review/branch protection, не force push защищённой ветки.
2. Согласовать точный staging-only набор host/config diff: две env строки Compose и stage.env параметры. Сохранить checksum/snapshot старых Compose/env/release identity. Никаких auth secrets в отчёт.
3. Проверить latest PC/cloud receipts и наличие stage backup, валидные rollback image/receipt/schema. Не вызывать BackupPull для имитации естественного запуска. При UNKNOWN — HOLD.
4. Через существующий staging manager: штатные locks, admission, pull опубликованного immutable image, остановка только stage proxy/app, backup stage DB, миграции 0058–0060 в staging и запуск штатного стека. Prod/DutyLog/MudHelper не останавливаются. Существующий manager сам управляет обычными stage dumps; его политику не менять и ручную очистку не выполнять.
5. После миграций/seed штатной среды отдельно выполнить reader-stage-fixture.mjs в app контейнере с явным READER_FIXTURE_USER_EMAIL существующего synthetic пользователя @example.invalid. Вручную не создавать deployment receipts; seed пишет только QA-данные. Никаких новых настоящих аккаунтов или паролей в коде.
6. Открыть stage.dracoteka.com/read/<полученный comicId> через существующий staging ingress/auth. Проверить точный deployed SHA, flag, приватность fixture, отказ upload, отсутствие bytea/assets на диске, лимиты 320 MiB/192 MiB heap и соседние контейнеры. Получить владельческую физическую приёмку.
7. Rollback при ошибке: сначала выключить reader flag, сохранить диагностику, восстановить прежние stage Compose/env и точный прежний digest через согласованный штатный механизм. Не откатывать production. Additive tables сохранять; schema rollback/restore только из принятого stage dump при доказанной необходимости и отдельном разрешении. Новые таблицы не удалять для косметической чистоты.

## Чеклист владельцу: Android и ПК

- Android Chrome: portrait/landscape, один палец прокручивает ленту; два пальца приближают нужную реплику; при отпускании второго пальца изображение не прыгает.
- Zoom/pan не перелистывает страницу. На базовом масштабе swipe перелистывает. При смене страницы масштаб сбрасывается, если сохранение масштаба выключено.
- Панели не перекрывают реплики. Проверить системные панели/safe area, погружение, возврат управления, системную кнопку Back и fullscreen fallback.
- Обзор всех 20 страниц открывается снизу, миниатюры ведут к нужной странице. Ввод номера работает. После поворота/режима чтения положение сохраняется.
- Быстро прокрутить вперёд и назад: геометрия ленты не прыгает, страницы подгружаются без пропуска порядка.
- Перезагрузить страницу и открыть вторую вкладку; сохранение переходит к ней после закрытия первой (аварийный TTL до 8 секунд). При конфликте события не теряются и не применяются к новой редакции молча.
- Последняя страница не отмечает всё прочитанным. Экран завершения предлагает явное подтверждение и необязательные оценку/отзыв через существующую карточку.
- Offline: очередь сохраняется; после сети приходит настоящий ACK. Нет ложного «сохранено». RESET не восстанавливает старые события.

Физические ощущения не заменяются headless WebKit/Firefox. До staging разрешения статус физической приёмки PENDING. Расширение VPS и реальные S3 расходы отложены.
