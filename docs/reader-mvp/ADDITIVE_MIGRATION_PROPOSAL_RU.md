# Additive migration proposal — НЕ ПРИМЕНЯТЬ

Только проект для последующей приёмки. Новых файлов drizzle, journal entries,
SQL подключений, backfill или изменения рабочих БД в этом этапе нет.

Добавить reader_editions (UUID, comic FK, revision, state, manifest digest,
timestamps), reader_pages (stable UUID, edition FK, position, asset identity),
reader_upload_sessions (owner FK на existing users, expiry, reserved quota),
reader_cursors (existing user/work FK, edition FK, page UUID, offset, mode,
revision), reader_progress (user/work/edition, completed contiguous count,
revision). Доступ только через существующие сессии/RBAC/CSRF Dracoteka.

Ограничения: unique(edition,position), positive position/bytes/dimensions,
unique stable page UUID в edition; offset 0..1; completed 0..page count через
транзакционный сервис; page FK должен принадлежать той же edition. Published
manifest/страницы immutable на уровне сервиса и защищённой DB write path.
Смена published pointer — одна транзакция с expected revision и audit actor.
Progress и cursor используют CAS `WHERE revision = expected`; конфликт 409,
а не blind last-write-wins. Signed URL и credentials в таблицах не хранить.

В comic_reading_settings добавить nullable published_reader_edition_id.
Существующие SINGLE/MULTI, external links и whole_comic_progress остаются.
Не backfill старые страницы из произвольных URL и не превращать внешний progress
в доказательство внутреннего чтения. Включение внутреннего reader — явное
действие ADMIN после проверки edition. Начальная политика переноса V1 progress
требует отдельного решения пользователя, cursor не выводится из pages+1.

Порядок будущего внедрения: additive create → compatibility tests со старым
приложением → feature OFF → локальные/staging проверки → явная публикация WHOLE.
Rollback приложения оставляет nullable columns/новые таблицы; не DROP и не
удалять загруженные assets. Частично завершённые uploads остаются непубличными.
Во время database restore согласовать generation DB и точный manifest/VersionId.

До реализации: проверить реальные provider limits и бюджет, транзакции
publish/reorder/finalize race, multiple devices, idempotency, роль ADMIN,
edition switch, namespace/version pins и отсутствие утечек подписей.
Локальный прототип использует только localStorage и тестовый adapter;
это не серверная гарантия авторизации, распределённой CAS или долговечности.
