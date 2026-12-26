> Исторический отчёт отдельного этапа. Текущий единый порядок: [PR81-COMBINED-WINDOW](PR81-COMBINED-WINDOW.md).

# approve-stage: изолированная приёмка и эксплуатационная процедура

Статус: PASS_LOCAL. RELEASE HOLD сохраняется. Установка на VPS, merge PR #81,
публикация и deployment не выполнялись. Production не изменён.

## Исходник и изменение

Оригинал: deploy/staging-approval/approve-stage.original.sh, получен чтением
/usr/local/sbin/approve-stage через SSH dracoteka. SHA-256:
3f00a8649437d2d7a596c3767a7ae50f322a1e27953d009a0000150e46b2cbab.
Наблюдавшиеся права root:0700. Метаданные чтения образа — PROVENANCE.json.

Новый wrapper запускает фиксированный root-owned Python-модуль с -I.
Разрешены только SHA40, sha256:digest64 и необязательное буквальное migrate.
Путь и локальный Docker socket фиксированы. Pull разрешён только из staging
GHCR repository; проверяются RepoDigests, Docker 29 image Id, linux/amd64,
OCI source/revision и единственный COMIC_DIARY_BUILD_SHA. Контейнеры не запускаются.
Это проверка согласованности image identity, а не криптографическая аттестация издателя.

Под operation.lock, общим с deployment manager, готовятся новый файл и отдельная
побайтовая резервная копия approval. Проверяются root ownership, private modes,
symlinks/hardlinks, JSON и отсутствие drift release/approval. Сохраняются uid/gid
и mode существующего approval (0400/0600). Копия fsync/readback выполняется до
единственной атомарной замены approved.json. schemaUpgradeFrom берётся из
текущего release.json. Неожиданные поля и небезопасные права дают отказ.

## Проверки и точные границы гарантии

23 unittest PASS в Linux root-контейнере, сеть отключена, репозиторий read-only,
временные файлы только в /tmp; Docker-команды подменены контролируемым fake.
Положительные сценарии с/без migrate, сохранение owner/gid/mode, backup readback;
невалидные аргументы/JSON/образ/права, конкуренция, drift, symlinks/hardlinks,
короткая запись, ошибки write/chown/chmod/fsync/link/rename и 16 контрольных точек.
Во всех проверенных собственных отказах до commit исходный approval сохраняет
байты, inode, uid/gid/mode, mtime/ctime. atime при чтении может измениться.
При чужой записи обнаруживается drift: чужое изменение не затирается.

После rename нет операций, способных вернуть штатный I/O failure: cleanup errors
не меняют успешный результат. fsync файла, backup и каталога выполняется до rename.
Это не гарантия crash-durability rename при отключении питания: post-rename
fsync отсутствует намеренно, чтобы не сообщать failure после изменения approval.
При kill/power loss в момент commit или потере SSH результат неоднозначен:
STOP, сравнить approval с ожидаемым JSON и сохранённой копией до deployment.
Нельзя обещать неизменность файла при аппаратном отказе или независимой root-записи.
Тесты не заменяют реальный pull следующего согласованного образа и live-приёмку.

Повторение из корня ветки (Docker Desktop/Linux, никаких VPS):

```powershell
docker run --rm --network none --memory 128m -e PYTHONDONTWRITEBYTECODE=1 --mount "type=bind,source=$($PWD.Path)\deploy\staging-approval,target=/qa,readonly" -w /qa python:3.13-alpine python -m unittest -v
```

## Установка — только после отдельного согласования

1. Зафиксировать точный commit, SHA-256 wrapper/module и исходника. Согласовать
   окно без staging deployment jobs. Не менять production/CI gates/SSH permissions.
2. На VPS повторно проверить hash helper относительно baseline. При расхождении STOP.
   Проверить trusted root/bin, существующий operation.lock, owner/mode approval,
   свободное место для pull. Не исправлять несовпадения автоматически.
3. Передать только approve-stage и approve_stage.py в приватный root-owned каталог
   подготовки. Проверить SHA-256 после передачи. Не передавать original как исполняемый
   кандидат; секретов в этих файлах нет. Не использовать /tmp без проверки ownership.
4. Под flock на /opt/dracoteka-staging/operation.lock сохранить старый helper через
   cp --preserve=all в уникальный root:0700 каталог, записать sha256sum и stat.
   Сохранить private копию approved.json и release.json, проверить cmp и owner/mode.
   Сохранить также прежний module, если существует; отсутствие записать явно.
5. В том же lock установить модуль через временный файл в bin, root:root 0700,
   проверить hash и атомарно rename в bin/approve_stage.py. Затем аналогично
   заменить /usr/local/sbin/approve-stage wrapper временным файлом в том же каталоге.
   Модуль устанавливается первым. Сам approved.json при установке не изменять.
   Убедиться, что shell wrapper LF. Освободить lock перед вызовом helper.
6. Без deployment выполнить отказ на неверных аргументах; approval hash неизменен.
   Для положительной эксплуатационной приёмки использовать только отдельно
   согласованные полные SHA/digest следующего staging image:
   sudo -n /usr/local/sbin/approve-stage <SHA40> <sha256:DIGEST64> [migrate]
   migrate добавлять исключительно по release-plan/согласованной схеме; это
   не разрешение на миграцию само по себе. Exit 75 = занят lock, а не approval.
7. После exit 0 проверить approved JSON, права и новую побайтовую backup-копию.
   Проверить release.json неизменён; приложение и schema helper не меняет.
   Только после отдельного разрешения продолжать штатный deployment gate.

## Откат — не deployment rollback

Остановить новые попытки approval/deploy и получить тот же operation.lock.
Проверить backup SHA-256 и owner/mode. Атомарно вернуть helper из проверенной копии
через временный файл в /usr/local/sbin; аналогично вернуть прежний module, если был.
Новые файлы/backup не удалять. Не запускать старый неатомарный helper автоматически.
Если положительная приёмка уже заменила approval и deployment ещё не начат,
сверить live release и согласовать возврат approval из точной private backup:
временный файл на том же FS, сохранение owner/mode, cmp, атомарный rename под lock.
Если deployment начат или release изменён — STOP: возврат approval не является
откатом БД/приложения. Нужен штатный deployment rollback runbook.

## Оставшиеся согласования

Установка helper и live-приёмка; merge/release PR81; установка stream.py и проверки
доставки/readback — самостоятельные операции, этим изменением не разрешены.
Классификатор, release gate, продуктовый код и рабочие schedules не менялись.
