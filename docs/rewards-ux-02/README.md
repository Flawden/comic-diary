# REWARDS-UX-02 — витрина рамок

Кандидат от staging `4dbc9db9f4bcdf838ec1ec1038663f8bacc11d0a` (PR81). Только Draft PR → staging. Merge, deployment, VPS и production не разрешены. RELEASE HOLD.

## Реализация

Общие компоненты Classic/Next: адаптивный каталог, контекстное меню, редактор и отдельные модальные окна персональной выдачи/достижений, поиск и пагинация, сохранение выбора, отображение владельцев. Пользовательская коллекция: фильтры, собственный аватар, примерка и явная установка. Общедоступность блокирует только дополнительные элементы настройки, не удаляя связи или ранее выданные права. Явный отзыв PUBLIC вынесен в отдельное подтверждаемое действие.

Модель источников и существующие триггеры выдачи/отзыва не переписаны. Добавлены frame-first операции над существующими связями и массовый отзыв только MANUAL. Оба редактора взаимно инвалидируют устаревшие revision; общая транзакционная блокировка сохранена. Изменение ссылки не отзывает уже выданное; отзыв достижения по-прежнему отзывает его источник, включая прежние связи. ON CONFLICT не восстанавливает явно отозванное.

Миграция `0072_rewards_ux_02`: приватное `admin_note` с пустым значением по умолчанию и частичный индекс активных владельцев. Без удаления/переименования таблиц и изменения старых миграций. Публичный SELECT имеет явный список полей без заметки; журнал не содержит её текста. Backup охватывает таблицу целиком и append-only rewards media; настоящее восстановление проверяется интеграционным тестом.

Публичные поля опубликованных рамок пока защищены. Владелец запросил отдельное решение: [предложение по редактированию](PUBLISHED-FRAME-EDITING-PROPOSAL.md). Внутреннее примечание редактируется при любом статусе. Нельзя считать редактирование опубликованных публичных полей реализованным этим PR.

## Проверки

- `npm run typecheck`, `npm run lint`, `npm run build` (с локальным фиктивным build DATABASE_URL; без подключения к VPS).
- `node --conditions=react-server --import tsx --test --test-concurrency=1 scripts/cosmetic-rewards.test.ts`: новая пустая изолированная PostgreSQL 17, полный upgrade с исторической бета-рамкой, повторные/конкурентные выдачи, независимые источники, удаление аккаунта, private notes, paged picker, взаимная защита редакторов и pg_dump → реальное pg_restore + SHA файлов.
- `scripts/cosmetic-rewards-browser.mjs`: реальная production-сборка по HTTPS loopback, реальные API/CSRF, upload/draft/edit/publish, массовая выдача с пагинацией и поиском, ретроактивная связь, global ON/OFF, установка/перезагрузка, self-grant 403, forged fields 400, foreign Origin 403, anonymous 401, отсутствие приватных заметок. 24 сочетания Classic/Next × tea/paper/night × 390/1440 × admin/collection; отдельные снимки редактора, создания, выдачи, достижений и примерки. Проверяется Escape, возврат фокуса, фокус внутри dialog, переполнение, загрузка изображений и отсутствие page errors.
- N+1: сравнение фактических SQL-вызовов при 1/25 пользователях, фиксированный потолок; декорации/владельцы извлекаются пакетно.
- Reader: существующие unit/TLS/queue/upload/frozen-media тесты и полный required CI с существующими браузерными сценариями читалки.

В обязательный PostgreSQL release checks добавлен визуальный шаг после существующей production-сборки. Его ошибка проваливает required check; screenshots-only artifact не содержит private.json, DB URL, cookie или TLS key. Бюджет job увеличен с 20 до 25 минут для дополнительного браузерного набора; условия publish/deploy, release gate и защиты веток не изменены.

### Повторение визуальной приёмки

1. Поднять отдельную PostgreSQL 17 на loopback: пользователь cosmetics_qa, порт 55872, новая БД cosmetic_rewards_review_<8 hex>. COSMETICS_TEST_DATABASE_URL задаётся только для неё. CI допускает только свой известный disposable service; fixture создаёт ещё одну новую БД, не меняет исходную.
2. Выполнить `node --conditions=react-server --import tsx scripts/rewards-ux02-fixture.ts`. Все имена/картинки QA синтетические и создаются только здесь. Секреты тестовых сессий остаются в игнорируемом `.qa/rewards-ux02/private.json`.
3. Создать одноразовый self-signed сертификат с SAN IP:127.0.0.1 в `.qa/rewards-ux02/key.pem` и `cert.pem`. Ключ не публиковать. `npm run build` с фиктивным build URL.
4. `node scripts/rewards-ux02-server.mjs`: HTTPS только 127.0.0.1:3315, AUTH/mail disabled, fetch провайдеров заблокирован. Host/Origin checks приложения не отключаются. Это custom HTTPS host production-сборки, не dev/HMR.
5. Задать COSMETICS_PLAYWRIGHT_MODULE на playwright-core/index.mjs вне dependencies проекта и при желании COSMETICS_BROWSER_OUTPUT. Запустить `node scripts/cosmetic-rewards-browser.mjs` (Edge Windows / Chrome CI). Только этот loopback context доверяет одноразовому тестовому сертификату.
6. Остановить свой fixture-процесс (SIGTERM или `stop` в stdin), затем свой disposable PG. Не копировать тестовые сессии в рабочие среды.

Старый `cosmetic-rewards-browser-fixture.ts` относится к прежней ручной процедуре; для нового набора используется только `rewards-ux02-fixture.ts`.
