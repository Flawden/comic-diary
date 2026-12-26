# Staging operational closure — 26.12.2026

Ветка codex/staging-ops-closure от актуального staging 8c76419. Рабочие деревья продукта сохранены. Production, VPS source/config, staging app, DNS/Tunnel, GitHub settings и существующие backups не изменялись. На ПК применён только UTF-8 BOM к staging-only sender с сохранением оригинала.

## Результаты

- Найден исходник потокового producer в существующем Recovery ZIP. Baseline SHA 6542674311b40ca984927a1624472bd4d95d1154968d179d9e067bf97712e240 совпал с stream.py.before-release-pin. Текущий серверный SHA 98103a7460118902b0152f96da40bfdb61107b2b4310553ebda8e2c2b7117de6. Код перенесён в deploy/stream-backup с provenance.
- Локально добавлены fail-closed проверки staging release.json; production early return и pin сохранены. Девять офлайн-тестов проходят в Linux, включая malformed/missing/oversized/symlink record, отсутствие обращения production к staging record и отказ при несовпадении реально запущенного образа. Серверное усиление не установлено.
- Кракозябры воспроизведены загрузчиком Windows PowerShell 5.1. До BOM символ U+2014 читался неверно, после BOM — верно. Текст и логика уведомления байт-в-байт прежние после удаления префикса BOM; оригинал сохранён рядом как .before-utf8-bom. Telegram-вызовов для теста не было; будущая реальная доставка остаётся проверкой следующего штатного события.
- PostgreSQL 17.11, все 29 community integration tests PASS. Новый тест проверяет рамки 21 различного автора и 80 отображаемых элементов: 10 SQL на уровне произведения, 11 на уровне главы; для одного и двадцати тредов одинаково. Исходный no-reply budget 9 не изменён. N+1 не обнаружен.
- Четыре последние staging ZIP на домашнем ПК перечитаны: общий SHA-256 и все 12 внутренних элементов каждого архива совпали с manifest. Все содержат действующий staging digest ef43cb8c7050375c261fcd267963e0e605d4802db29791bf7104845fe2bf9e45.
- Последние отметки доставки: ПК 26.12 01:00:10 UTC; cloud status DIRECT_REPOSITORY_READBACK_PASS, verifiedAt 26.12 01:23:14 UTC. Это чтение уже выполненного readback status, а не новый облачный restore drill. Облако не зависит от включённости ПК.

## Таймаут deployment

GitHub run 51512346891: весь workflow 51:52, **Deploy staging job 38:41**, SSH step 38:33. Лимит 60 минут относится к job; наблюдаемый запас — **21:19**. В логе 32 сообщения ожидания точного операторского approval, с 05:02:55 до 05:27:21 UTC. Значительная часть времени ушла на admission, а не работу приложения.

Лимит не увеличен. Эти измерения не доказывают worst-case гарантию: последовательные максимальные timeout внутренних операций и ожидание approval могут исчерпать общий budget. Перед следующим окном подготовить точный SHA/digest и approval своевременно, при исчерпании admission остановиться/перезапустить job, не обходить gate. Увеличение timeout и redesign CI не выполнялись.

## Прерванная PC-доставка

24.12 13:15:17 UTC Task Scheduler Event 201: 3221225786 = 0xC000013A. Это прерывание процесса, а не доказанная сетевая ошибка. Инициатор не установлен. В 13:30:20 retry обнаружил INTERRUPTED_PREVIOUS_RUN, соответствующий alert имеет delivered=true/attempts=1, а в 13:30:30 новая доставка завершилась PASS. Последующие проверенные доставки 25.12 01:51, 25.12 13:00, 26.12 01:00 UTC также PASS. Текущий LastTaskResult=0, missed runs=0. Retry/триггеры/привилегии не менялись; аварийное прерывание заново не устраивали.

Не заявляется бессрочно доказанный RPO. Наблюдать следующие штатные циклы; при повторении 0xC000013A сопоставить события процесса/сеанса, не менять таймаут наугад.

## Оставшиеся согласования

1. Review/merge только в staging; текущая задача сама по себе не разрешает deployment приложения или production merge.
2. Отдельно согласовать установку локального усиления producer на VPS с staging readback. Уже работающая серверная dynamic-pin правка остаётся неизменной.
3. approve-stage успешно проверен владельцем только на отказах; положительная приёмка этого helper ещё не выполнена. Не считать его аттестованным по факту наличия файла.
4. Независимо сохранить новый не содержащий секретов code companion. Прежние Recovery Kits, credentials и OWNER_KEY_COPY_PENDING не менялись.
5. Визуальная приёмка наград, рейтинг/фоны, memory plateau и физический Android остаются отдельными задачами. RELEASE HOLD сохраняется.

Артефакты: Documents/Dracoteka-Reports/STAGING-OPS-CLOSURE — timing, encoding, PC readback, sanitized cloud status, тесты и code companion. Первый локальный прогон community запущен до готовности disposable PostgreSQL: ошибка connection terminated сохранена отдельно; после TCP SQL readiness миграция и все проверки прошли. Тестовые targets строго localhost, рабочая БД не использовалась.
