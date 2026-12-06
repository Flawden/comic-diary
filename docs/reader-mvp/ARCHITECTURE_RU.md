# READER-MVP — проект, не production implementation

05.12.2026. Отдельная ветка `codex/reader-mvp-design-20261205` от принятого
PR69 SHA 24c3c40. Нет migrations, новых app routes, реального S3 или deployment.
PR68 adapter остаётся отдельным прототипом и не импортирован в этот worktree.

## Граница MVP

Первая единица публикации — **WHOLE: цельный комикс без томов/глав**. В текущем
коде SINGLE называется «Однотомник» и может иметь главы; не превращать такие
произведения в WHOLE автоматически. Для SINGLE/MULTI существующие главы и внешнее
чтение сохраняются; расширение reader на главы — после MVP. На карточке WHOLE
одна «Основная история», страницы/время/рейтинг, сцена прогресса и Continue.

Один уполномоченный администратор готовит draft, проверяет и публикует edition.
Читатель выбирает вертикальную ленту или одну страницу, возвращается к позиции.
Без платежей, DRM, canvas-редактора, собственного backup engine, CDN-сервиса,
офлайн-каталога и зависимости от домашнего ПК.

## Уже существующие данные

`comic_reading_settings`: SINGLE/MULTI/WHOLE, totalPages, pageUrlTemplate,
revision. `whole_comic_progress`: pages/revision пользователя, связь с library.
`whole_comic_scenes`: пороги 0,10,…100 и desktop/mobile/wide варианты.
`modules/whole-comic/policy.ts`: проценты, выбор сцены и внешняя ссылка.
Это рабочая V1 модель; новые сущности ниже — только логическая спецификация.
Не подменять существующий progress или URL-template без явного перехода.
Модель WHOLE допускает 100000 страниц, прототип storage — 2000: новые внутренние
публикации пока ограничить меньшим лимитом, старые записи не обрезать.

## Предлагаемая модель

| Сущность | Ключевые данные и инварианты |
|---|---|
| ReaderEdition | id, comicId, DRAFT/READY/PUBLISHED/RETIRED, revision, createdBy; published manifest immutable |
| ReaderPage | stable page UUID, editionId, position 1..N, source SHA; position уникальна в edition |
| StoredAsset | environment, bucket logical ID, opaque key, **VersionId**, SHA256, bytes, MIME, width/height, UPLOADING/VERIFYING/READY/FAILED |
| UploadSession | actor/work/edition, expiry, reserved bytes/count, idempotency key, per-file result; не авторизует чужие paths |
| ReaderCursor | user/work/edition, page UUID + viewport offset, mode, revision, updatedAt |
| ReadingProgress | отдельно от cursor: completedPages/furthest boundary, explicit reset revision; не равно числу GET-запросов |

Оригинал и оптимизированный asset связаны source SHA; исходники не уничтожать.
Ключ объекта создаёт сервер с UUID/nonce, а не сдвигаемый номер страницы. Номер
есть только в manifest: перестановка страниц не требует перезаписи S3 объектов.
Adapter `prepareUpload(workId,page,…)` сейчас принимает ordinal: перед интеграцией
нужно уточнить его контракт под stable asset UUID/edition namespace; не менять
прототип незаметно. Бакет/environment задаётся серверной конфигурацией.

## Административный поток и публикация

1. Создать draft WHOLE; список файлов с явным естественным порядком имён
   и номерами. Перед загрузкой показать порядок. Поддержать кнопки ↑/↓ и
   keyboard reorder; drag-and-drop — дополнительный способ, не единственный.
2. Локально проверить count/bytes/type/dimensions; показать квоту, размер и
   количество. Проверка браузера удобна, но не доверенная серверная граница.
   Имеющийся small benchmark не назначает production quality profile.
3. Сервер проверяет ADMIN, CSRF/Origin, work permission, бюджет и лимиты;
   резервирует quota; выдаёт краткоживущие URL только на выбранные immutable keys.
   Без credentials в браузере и без импорта server adapter в client graph.
4. Ограниченная очередь upload (первоначально 2), затем **серверный verify**
   checksum/Content-Length/real decode/VersionId. Decode admission ≤1/process,
   очередь ≤2 до GET buffer, bounded time/RAM/CPU. Прототип PR68 пока такого
   admission не реализует; реальная provider проверка остаётся обязательной.
5. Ошибка одной страницы не стирает успех остальных. Повтор идемпотентен;
   после обрыва восстанавливается session state, не повторяется весь work.
   Истёкший URL обновляется после новой авторизации. Закрытие окна не публикует.
6. Предпросмотр всегда помечен «Черновик», доступен ADMIN, не индексируется;
   показывает оба режима и мобильную ширину. Публикация недоступна при missing/
   failed/duplicate positions, unknown quota, invalid manifest или неподтверждённой
   версии. Повторное нажатие Publish не создаёт вторую edition.
7. Publish — одна DB-транзакция: optimistic edition revision, все READY,
   точный ordered manifest digest, смена published pointer + totalPages + audit.
   При гонке загрузки/удаления/reorder — 409 и повторный preview, не partial publish.
   Предыдущая публикация остаётся доступной до успешного commit.
8. После публикации edition immutable. Правки через новый draft, не заменять
   опубликованные bytes/VersionId. Не удалять старые editions/objects автоматически.
   Storage GC и retention не входят в MVP.

## Выдача и Next.js граница

Server Components получают публичную метаинформацию/manifest projection, проверяют
доступ к произведению. Client island содержит режим, навигацию, viewport и очередь
progress; `'use client'` только на этой границе. Next16.4.5 bundled guides
`use-client.md` и `server-and-client-boundary.md` просмотрены; существующий app
layout/авторизация переиспользуются, не создаётся параллельная auth система.

Предлагаемые endpoints (не реализованы):

- ADMIN create/update draft, upload intent, finalize/verify, preview, publish.
- Reader manifest(work, edition) без private keys/credentials; page grant по
  page UUID и опубликованной edition, после проверки прав и бюджета.
- Cursor/progress PATCH с user session, edition/revision и idempotency key.

Server-only facade вызывает PR68 `prepareUpload/verify/readUrl` после принятой
провайдерной проверки. Клиент не передаёт arbitrary bucket/key/URL для proxy fetch.
Авторизация на каждом grant; только READY опубликованная VersionId. GET URL до
120s, no-store response, Referrer-Policy no-referrer; signed query не в logs,
analytics, history, localStorage или crash reports. Не отдавать все 2000 URL сразу:
текущая страница + максимум следующая. Истёкший URL обновляется без потери позиции.
Если доступ отозван, новые grants запрещены; старые могут жить до expiry.
S3 public ACL/CORS не заменяют эту проверку. Тестовые и рабочие environment изолированы.

## Чтение, прогресс и мобильный интерфейс

- По умолчанию вертикальная лента: центральная колонка, естественный масштаб,
  placeholder с известным aspect ratio; ограниченный DOM window, не 2000 img.
  Первая страница eager, следующая заранее по бюджету, остальные lazy/windowed.
  Смена ширины/режима сохраняет page UUID + offset, не только scrollY.
- Постраничный режим: предыдущая/следующая, номер/total, jump input. Стрелки
  клавиатуры не перехватываются в input; свайп не мешает нативному zoom/scroll.
  Pinch-to-zoom, focus ring, screen-reader labels, reduced-motion и touch ≥44px.
- Cursor сохраняется debounce (примерно 1s), при page boundary и уходе;
  неподтверждённое сохранение явно отмечено. Retry не увеличивает completedPages.
  Offline очередь содержит только work/edition/page/offset/revision, не signed URL.
- Cursor и «прочитано» раздельны: переход в конец не означает чтение всех страниц.
  Последовательное завершение границ страниц формирует contiguous progress;
  явная кнопка «Отметить прочитанным»/сброс допускает осознанную корректировку.
  Это пользовательская отметка, не доказательство реального внимания/времени.
- На двух устройствах автоматический retry не уменьшает progress; 409 сообщает
  новую server revision. Явное уменьшение/сброс — отдельное подтверждаемое действие.
  MVP хранит одну текущую позицию, не полную историю действий/времени просмотра.
- Сцены WHOLE используют существующие пороги по completedPages: до 10% обложка,
  затем 10…100. Никакого сравнения по округлённому display percent.
  На 100%: «Прочитать заново», не несуществующая страница N+1.
- Guests: локальный cursor допустим, синхронизация после login по подтверждению,
  без автоматической перезаписи аккаунта. Добавление в library явно и с существующими
  правилами согласия; не создавать невидимые library связи ради progress.
- Новая edition: старый progress не переносится по ordinal автоматически.
  Стабильные page UUID/source SHA могут дать явное сопоставление; при вставке,
  удалении или reorder показать выбор «Начать редакцию»/«Остаться в предыдущей».
  Нельзя подтверждать новую edition результатами чтения старой.

## Сбои, расходы и независимость от ПК

403 → обновить grant после проверки session, 404/version mismatch → остановить
страницу и сообщить ошибку, не переключать на latest version. Offline → оставить
позицию и Retry, quota/budget exceeded → прекратить новые grants/upload intents.
Provider hourly traffic cap не является мгновенным hard budget; pre-existing
replayed URLs остаются риском. Не обещать offline reading или неизменную цену.

Первоначальная batch оптимизация на ПК принята как подготовка файлов. После
успешной публикации данные читаются из S3, сервер хранит manifest и прогресс;
выключенный ПК не влияет на штатную читалку. Не делать ПК proxy/origin/worker
для каждого запроса. Independent page backup: originals + optimized + manifest,
на ПК и другом независимом аккаунте/хранилище с Recovery Kit и restore check;
versioning одного S3 не является backup. Действующий V1 не менять этой задачей.

## Приёмка будущей реализации и порядок

1. Принять scope WHOLE, UX и правила progress/edition. Получить реальные размеры
   произведений, утвердить quality/limits и экономику; не придумывать размеры.
2. Отдельно принять provider preflight PR68: private least privilege, SigV4,
   Content-Length, CORS, VersionId/replay, RU/UA networks и budget stop.
3. Только после разрешения — additive migration plan с backfill/rollback,
   авторизацией, upload session/manifest/edition транзакциями и tests.
4. Проверки: reorder/publish race, потеря ACK, повтор finalize, broken signature,
   zip/path/SSRF inputs, MIME mismatch/decode bombs, count/bytes/pixels limits,
   worker saturation, 401/403/429/offline, edition switch, два устройства,
   0/1/9/10/99/100%, library revision, отсутствие secrets в diagnostics,
   mobile/keyboard/zoom. Прототип UI не доказывает эти backend гарантии.
5. Staging acceptance и будущий продуктовый release — отдельное согласование.
   Нынешний HOLD и PR69 не меняются ради reader. PR65/66 остаются отдельным процессом.
