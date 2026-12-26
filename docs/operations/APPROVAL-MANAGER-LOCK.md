> Исторический отчёт отдельного этапа. Текущий единый порядок: [PR81-COMBINED-WINDOW](PR81-COMBINED-WINDOW.md).

# approve-stage + deployment manager: совместная приёмка

Статус: PASS_LOCAL; установка и эксплуатационная приёмка НЕ выполнены.
RELEASE HOLD. Отдельная ветка codex/approval-manager-lock от 4875eeb.

## Подтверждённая гонка

Установленный /opt/dracoteka-staging/bin/manager.py побайтово совпал с исходником:
SHA-256 602985dd93fd699136fa56c707d172e462336f476fd11557f86679aa4db703ed.
Последовательность до исправления:

1. Manager читает approval A через state(), ещё без flock.
2. Helper получает operation.lock и атомарно заменяет A на B, освобождает lock.
3. Manager получает lock, но продолжает с A. Запрос A всё ещё проходит проверку
   exact approval, хотя текущее одобрение уже B. Probe также использует старую версию.

LOCK_NB не предотвращает это: во время шага 3 lock уже свободен.
Это риск устаревшего разрешения, а не обход прав неавторизованным пользователем.

Минимальное исправление: проверки trusted scope вынесены в scope(); они выполняются
до открытия lock и повторно из state(). Чтение approval и проверка probe identity
теперь выполняются только после успешного flock, lock удерживается до завершения
probe/deploy. Отдельной блокировки или изменения helper не требуется.

## Сверка фактического окружения (SSH только чтение)

- Docker Engine 29.10.2. Image Id = release digest = staging RepoDigest:
  sha256:ef43cb8c7050375c261fcd267963e0e605d4802db29791bf7104845fe2bf9e45.
- linux/amd64; OCI source https://github.com/Flawden/comic-diary;
  OCI revision и единственный COMIC_DIARY_BUILD_SHA =
  8c76419cde492fd1f8fba425431d1bbd45d43f1c.
- release.json: ровно sha,digest. approved.json: sha,digest,
  schemaMigrationsAllowed=true, schemaUpgradeFrom=b5d29c4976f6f4d7145e8152449bc44e4f5b8c26.
  Оба record проверены новым helper офлайн: PASS. Старое schemaUpgradeFrom допустимо
  для существующего approval; при следующем migrate helper использует текущий release.
- root/bin root:root 0755; G3_OWNED, approved.json, release.json, operation.lock
  root:root 0600, не symlink, один FS. manager root:root 0555.
- Helper и manager используют один путь /opt/dracoteka-staging/operation.lock.
  Файл lock при установке нельзя удалять/заменять: flock привязан к inode.
- Исходный helper на VPS не изменён: SHA-256
  3f00a8649437d2d7a596c3767a7ae50f322a1e27953d009a0000150e46b2cbab.

## Доказательства

Изолированный Linux-контейнер, сеть none, исходники read-only, fake Docker.
Шесть новых тестов с реальным flock и реальной атомарной заменой helper:
замена до flock, запрет устаревшего deploy, probe identity, manager блокирует helper,
busy manager не читает state, освобождение lock после ошибки JSON.
На исходном установленном manager: 3 failures + 1 error — воспроизведение дефекта.
На исправленном: все 6 PASS; вместе с существующими контрактными 14 PASS.
Регрессия helper: 23 PASS. Фактические record/image metadata: офлайн PASS.
Никакие реальные контейнеры, БД или credentials не использовались в тестах.

## План совместной установки — требует отдельного разрешения

1. Согласовать точный combined SHA и интеграцию manager patch в staging source,
   пройти required checks без обхода protection/release gate. Проверить release-plan.
   Новый код не предполагает изменения продукта, image, схемы или production.
2. Важный gate: verify_receipt.py сверяет hostConfigHashes с source manager.py.
   Новый manager + старый CI source (включая неизменённый PR81) несовместимы.
   До согласованной интеграции и совпадения исходника установка заблокирована.
   Не подменять receipt, не исключать manager из хешей и не менять classifier ради merge.
3. Остановить допуск новых staging deploy jobs в согласованном окне, дождаться
   завершения уже запущенных; queued старые jobs не должны затем возобновиться.
   Это организационный checkpoint, не предложение менять GitHub settings сейчас.
4. Под общим operation.lock сохранить root-only rollback bundle: helper, manager,
   прежний module (либо факт отсутствия), approved/release, stat и SHA-256;
   cmp/readback. Проверить baseline hashes и отсутствие drift, иначе STOP.
   Установщик не должен сам запускать manager/helper, пока держит тот же lock.
5. Установить module, затем исправленный manager, затем wrapper через временные
   файлы в соответствующих каталогах и атомарный rename. Сохранить manager 0555,
   helper 0700, module root-only 0700; approval/release не менять при установке.
   Сверить canonical LF hashes со согласованным CI source. Освободить lock.
6. Отрицательная live-приёмка: неверные args -> ненулевой exit, approval неизменён;
   занятый lock -> exit 75, без writes. Положительная приёмка только согласованной
   staging SHA/digest; для текущей уже установленной версии без migrate.
   Сверить новый approval, backup bytes/owner/mode, release и отсутствие deployment.
   Если это лишь проверка текущей версии, отдельно решить возврат исходного approval
   под lock либо сохранение нового; не оставлять неучтённое изменение разрешения.
7. Отдельно согласованный manager probe: live health/auth checks могут создавать
   временную сессию, поэтому здесь не запускались. Проверить реальный receipt
   штатным verifier из matching source, без фиктивных hashes. Возобновлять staging
   deployment только после PASS. Положительный helper не является deployment.

## Совместный откат

Запретить новые staging jobs, дождаться/исключить активный manager, взять прежний
operation.lock (не заменять файл). Если deployment/schema не менялись, вернуть
проверенные manager/helper/module через same-directory rename с исходными правами;
approval возвращать только из проверенной копии после проверки release drift.
Новые backup не удалять. Согласовать CI source с восстановленным manager: до этого
receipt gate закономерно STOP. Сам откат файлов не разрешает запуск старых jobs.
При уже начавшемся deployment/изменившемся release — STOP, штатный release rollback;
не выдавать возврат approval за откат приложения/БД. После неоднозначного crash/SSH
outcome сначала сверить hashes и файлы (граница атомарности описана в предыдущем отчёте).

## Ограничения

Изменений VPS, merge, push и deployment нет. Реальная совместная установка,
эксплуатационная положительная приёмка и интеграция с CI остаются несогласованными.
Production и работающий staging не изменены.
