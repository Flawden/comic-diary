# PR81 — единый кандидат и окончательный порядок эксплуатационного окна

## Scope и граница текущего разрешения

В едином head codex/staging-ops-closure объединены исходный PR81 (8700407),
документация приёмки (6ae38ab), approve-stage-hardening (4875eeb),
approval-manager-lock (9e8e074) и обязательный CI runner.
База staging при сборке: 8c76419cde492fd1f8fba425431d1bbd45d43f1c.
Нет изменений src/, public/, drizzle/, Dockerfile, зависимостей или продукта.
Изменение scripts/community01-integration.test.ts — тест бюджета запросов из PR81.
Продуктовый image на VPS этим PR не меняется автоматически при push в head-ветку.
После будущего merge требуется обычная сборка staging image с точным merge SHA:
release classifier и release gate не обходятся. Production остаётся на HOLD.

Сейчас разрешены только push Draft PR и CI. Все последующие действия окна требуют
отдельного согласования владельца. Staging работает в прежнем состоянии.

## Обязательный CI

В существующем required check Verify (название и protection не меняются) шаг
Mandatory staging helper and manager acceptance запускает pinned Python 3.13 Alpine
по digest в Linux root-контейнере. Сеть none; нет Docker socket/host credentials;
исходники read-only, root filesystem read-only, /tmp отдельный ограниченный tmpfs.
Только CHOWN/DAC_OVERRIDE нужны для проверок ownership и private files; privileged нет.
/tmp exec нужен для тестового fake-docker executable, а не для доступа к host Docker.

ci_acceptance.py отказывает вне Linux/root; проверяет minimum test count,
полноту фактического запуска и отсутствие skipped. Успешный unittest с пропусками
считается FAIL. Итоговый JSON и подробный журнал сохраняются CI artifact.
Текущий состав: 23 helper + 6 lock + 8 существующих contract + 5 runner guard = 42.
Остальные required checks Windows backup client и PostgreSQL release checks сохранены.
Source classifier берётся из trusted base. Не меняются allowlist, release gates,
production literal false или receipt verifier.

## Admission до открытия окна

1. Получить окончательное разрешение на merge, совместную установку, staging release
   и отдельную замену stream producer. Draft PR пока не выводить из Draft автоматически.
2. Сверить remote staging и PR head, ancestry и required checks именно этого SHA.
   При drift базы либо изменении head повторить нужные проверки; старый CI не переносить.
   Проверить реальный release-plan artifact. UNKNOWN / requiresDeployment=true /
   safeSourceOnly=false означает стандартный release, а не право пропустить его.
3. Проверить read-only live hashes, release/approved, marker, права, свободное место,
   Docker identity, backup authority и свежесть независимых копий. Baselines:
   manager 602985dd93fd699136fa56c707d172e462336f476fd11557f86679aa4db703ed;
   helper 3f00a8649437d2d7a596c3767a7ae50f322a1e27953d009a0000150e46b2cbab;
   stream 98103a7460118902b0152f96da40bfdb61107b2b4310553ebda8e2c2b7117de6.
   Любое расхождение — STOP; не устанавливать поверх неизвестного состояния.

## Переход без старых deployment jobs

4. Объявить freeze staging merge/push/manual rerun для всех операторов. По Actions API
   перечислить ВСЕ queued/in_progress/waiting/pending push workflows для staging,
   включая старые runs и attempts. Дождаться окончания действующего deployment;
   не отменять процесс посередине возможного изменения БД. Старые queued/retrying
   runs отменять только после проверки, что host manager не выполняет мутацию.
   Не трогать production/другие jobs. Сохранить IDs и terminal statuses.
5. Временно закрыть ТОЛЬКО SSH deployment identity draco-stage-deploy, сохранив
   точную защищённую копию её dedicated authorized_keys с owner/mode и SHA-256.
   Путь получить из getent passwd, проверить, что файл относится только к этой
   identity и содержит ожидаемый forced staging dispatcher. Если есть другие
   identities или нестандартный AuthorizedKeysCommand — STOP и уточнить процедуру.
   Подменить dedicated authorized_keys атомарно пустым private файлом с прежними
   owner/mode. Это deny-only maintenance, не изменение GitHub Secrets, sudo, sshd,
   firewall или SSH оператора. Этот шаг — только план, сейчас НЕ выполнен.
6. Проверить отказ именно restricted staging SSH identity. Закрытие ключа не
   завершает существующие SSH-сессии: отдельно дождаться их окончания и убедиться,
   что старых manager/ssh_entry процессов нет. Повторно проверить terminal statuses
   старых Actions runs. При отсутствии доказательства drain — STOP.
   Один operation.lock недостаточен для старого manager: approval читался до lock.

## Совместная установка перед merge

7. Взять существующий /opt/dracoteka-staging/operation.lock; НЕ заменять inode lock.
   Если busy — дождаться штатного завершения. Сохранить private rollback bundle:
   manager/helper/module (или факт отсутствия module), approval/release, stat,
   SHA-256, canonical source hashes, копию dedicated authorized_keys отдельно.
   Readback/cmp обязательны; старые файлы и backups не удалять.
8. Из проверенного head подготовить файлы рядом с конечными путями (тот же FS).
   Порядок: bin/approve_stage.py root:root 0700 → bin/manager.py с прежними
   root:root 0555 → /usr/local/sbin/approve-stage root:root 0700. Каждый файл:
   staged copy, chmod/chown, hash, atomic rename, повторный hash. Сбой середины
   установки: SSH fence остаётся закрытым, возврат всего комплекта, не partial release.
   approved.json/release.json при установке не менять. Освободить lock.
9. Положительная приёмка helper без deploy: одобрить ТОЧНУЮ текущую live SHA/digest
   без migrate; проверить новые JSON, backup, owner/mode, отсутствие изменения release.
   Отрицательные args и busy lock не должны изменять approval. Реальную гонку на
   живом сайте не провоцировать: её проверяет изолированный mandatory CI.
   Локальный root manager probe (создаёт временную тестовую сессию) проверить штатным
   verify_receipt.py ИМЕННО из combined source. Сохранить настоящий receipt.

## Merge, публикация и deployment

10. Убедиться, что host manager hash совпадает с combined source и PR81 всё ещё имеет
    зелёные required checks; вывести из Draft и merge штатными protections.
    Не делать force push/admin bypass. Зафиксировать НОВЫЙ staging merge SHA.
    Старый head SHA и синтетический PR merge SHA не являются release SHA.
11. В новом push workflow дождаться required checks, classifier и Publish immutable
    image; записать registry digest из реального output/retention evidence.
    SSH fence пока закрыт: deploy job может завершиться SSH 255 — это ожидаемый
    maintenance FAIL, не успешный deployment. Не ждать, что этот run сам восстановится.
    Никакие старые jobs не должны снова подключаться. Не подделывать receipts.
12. Проверить содержимое merge-tree manager/helper против установленного комплекта.
    Одобрить helper только точную пару MERGE_SHA / PUBLISHED_DIGEST без migrate
    (PR81 не добавляет schema migrations). Проверить OCI identity и backup approval.
    Пока этого нет, restricted SSH вход не открывать.
13. Перепроверить список старых runs: все terminal и никакого manual rerun.
    Атомарно вернуть точный authorized_keys с прежними owner/mode, проверить hash.
    Теперь fixed manager читает только новое approval под lock; старые SHA не одобрены.
    Если Deploy staging нового run уже неуспешен из-за fence, re-run-failed-jobs
    разрешать исключительно для этого нового run/SHA после проверки сохранённых
    publish outputs. Если GitHub не предоставляет digest предыдущего успешного
    publish job, STOP: использовать отдельно согласованный полный rerun с повторной
    сверкой нового digest, не ручной deployment в обход CI. Конкурентный run запрещён.
14. Дождаться реального Deploy staging PASS и verify_receipt exact host hashes,
    SHA/digest/schema/backup checkpoints. Проверить приложение, реальную авторизацию,
    запись/повторное чтение и рабочую доступность staging. Reader/flags не менять.
    Production job остаётся skipped. Не считать установку manager deployment продукта.

## Отдельная установка stream producer и backup acceptance

15. Только если включено в разрешение окна: выполнить процедуру контролируемой
    установки stream.py из PR81-FINAL-ACCEPTANCE.md под существующими backup locks,
    с исходным hash, root backup, прежним owner/mode и атомарной заменой.
    Это общая программа: production early return, pin и остальные функции неизменны;
    не запускать production backup ради проверки. App deployment host tooling сам не
    устанавливает. Windows sender также не устанавливается Docker deployment:
    сверить отдельный staging client/BOM, не менять существующую production task.
16. Новая staging generation, cloud readback и независимая доставка на ПК с SHA-256;
    повторная проверка старой копии не равна новой доставке. Подтвердить ближайший
    штатный цикл; реально доставленный текст уведомления проверять при штатном alert,
    не утверждать исправление по одному offline BOM probe. Сохранить все snapshots.
    Forget/prune и изменение schedules не входят в это окно автоматически.

## Rollback и STOP

До merge/deployment: держать SSH fence, взять общий lock и вернуть полный комплект
manager/helper/module/approval из проверенного bundle, затем matching old source
contract; только после проверки вернуть dedicated key. Сохранить новые backups.
После merge, но до app deployment: новый CI ожидает новый manager hash. При возврате
старого manager не открывать SSH и не запускать jobs; сначала отдельно согласованный
source revert либо исправление с новыми required checks. Старый receipt не выдавать
за новый. Кодовый revert не является откатом БД.
Если app deployment уже начат — следовать штатному manager rollback. После публичных
persistent writes не выполнять слепой возврат данных. При STAGE_ROLLBACK_REQUIRES_OPERATOR
оставить fence и STOP, сохранить dumps/media и привлечь владельца.
Возврат stream.py не требует возврата БД, но любые созданные copies сохраняются.
При потере связи/питания в commit проверить фактические hashes/approval/backup до
повтора. Никакого таймера, автоматически открывающего maintenance fence, не создавать.

## Оценка окна и доказательства

Планировать 90 минут; старый app deployment занимал 51м52с при timeout 60 минут,
поэтому запас лишь 8м08с. Не начинать deploy без готового approval. Фактическая
продолжительность CI/build/escrow заранее не гарантирована. Общий timeout текущего
job и retry budget не меняются этим кандидатом; при недостаточном запасе — STOP
и отдельное согласование, не ослабление проверок. Во время SSH maintenance работающий
staging остаётся доступен; приложение приостанавливает только штатный deployment.
Сохранить run IDs, все hashes/owner/mode, настоящий receipt, backup readbacks и
фактический downtime. CI PASS не означает live acceptance или снятие RELEASE HOLD.
