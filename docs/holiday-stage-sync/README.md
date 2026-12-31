# Праздничный hotfix: source parity со staging

База — staging c92e780 (PR85). Источник праздничного функционала — фактически выпущенный production merge PR88 `9a947d7b5885edcd48ef2e5c4dde922ea3c49458`.

## Перенос

Все файлы `src/shared/holiday/` перенесены побайтно с принятого production. SOURCE-PARITY.json фиксирует SHA-256; обязательный тест проверяет их без зависимости от истории Git. Сохранены 12 палитр, default «Уютное Рождество», legacy OFF и memory fallback, все параметры, чёрный снег «Северус», caps, reduced motion и cleanup.

Адаптированы только точки интеграции: staging AppShell сохраняет initialTheme/DesignProvider/SiteDecoration; каталог использует CatalogPage, а продолжение чтения — отдельные карточки. Гирлянда охватывает внешний контур карточек. Существующие mobileSrc, Classic/Next, frames, achievements и reader source не заменяются production-версиями. Reader/admin исключены общим production policy. Фирменный логотип не меняется.

Production Compose, backup/operator code, hotfix publication workflows и замороженные policies PR86–88 сюда не переносятся. Staging CI и release gates сохраняются. Дополнительно обязательны unit/parity/Compose tests и browser job для реальных общих компонентов под обоими наборами Classic/Next theme tokens. Публикация staging теперь также зависит от успешного holiday-compatibility job. Это усиление, не снятие прежних checks.

## Флаги и выпуск

Оба Compose-контракта (исторический deploy/staging и фактически используемый deploy/staging-migration) передают независимые `STAGE_HOLIDAY_SNOW_ENABLED` и `STAGE_HOLIDAY_GARLAND_ENABLED` в runtime HOLIDAY_* с default=false. Отсутствие флага не включает эффект. Сам перенос исходников не изменяет env на VPS и не включает праздник. Дату выключения и staging activation нужно согласовать отдельно.

PR подготавливается в staging. Merge в staging запускает действующий release pipeline; до согласованного окна merge/deployment не выполнять. Production, VPS, БД и secrets не меняются. Reader OFF, основной RELEASE HOLD сохранён.

## Проверки и пределы

Локальные unit и source/Compose parity тесты, TypeScript, lint и production build. Браузерный harness — production-mode React SSR/hydration реальных HolidaySnow/CoverImage/preferences/garland/snow компонентов на синтетических карточках; Chromium/Firefox × Classic/Next × 390/1280 × три темы (24 сценария), без внешних запросов/БД. Включает 12 палитр, пределы параметров, сохранение original→classic/старого OFF, пасхалку, caps, ссылки, reduced motion и cleanup. Все console/page errors остаются ошибками теста. Это компонентная совместимость, не заменяет полную приёмку развёрнутого staging с его БД и настоящим каталогом.

## Следующий этап

По согласованному release-1.0 плану следующим идёт ACHIEVEMENTS-02E. Локальные 02B–02D/reader-time checkpoints не находятся в origin/staging; они сохраняются отдельно. Ветка codex/achievements-02e начинается от 1d9cd76. Первый шаг — аудит контрактов 02E.1 и сверка guard/schema/hash перед проектированием activation/revision3. Новые persisted receipts/activation protocol, grant latency SLO и complexity caps нельзя считать уже согласованными. Performance HOLD 02C и исходные нормативы сохраняются; реальные выдачи и активация в окружениях не разрешены.

Первый CI остановился до браузерных тестов: ubuntu-latest оказался Ubuntu26.04, не поддерживаемой закреплённым Playwright1.57. Browser job закреплена на Ubuntu24.04; браузерные assertions и обязательность evidence не ослаблены. Первоначальный FAIL сохранён, пропущенные сценарии не считаются PASS.
