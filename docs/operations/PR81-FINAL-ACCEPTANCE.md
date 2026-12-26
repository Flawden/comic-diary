> Исторический отчёт отдельного этапа. Текущий единый порядок: [PR81-COMBINED-WINDOW](PR81-COMBINED-WINDOW.md).

# PR81 — финальная подготовка, 26.12.2026

## Проверенный кандидат

PR81 остаётся Draft, head 870040703262bed00ca3cfe1fd44dea114a8da21, staging 8c76419cde492fd1f8fba425431d1bbd45d43f1c. Отставания нет, один собственный коммит, merge state CLEAN. CI #722 / run 51930939981 SUCCESS. Обязательные Verify, Windows backup client, PostgreSQL release checks — SUCCESS; strict branch protection сохранена. Classifier SUCCESS означает успешный расчёт плана, а не разрешение пропустить deployment. Publish и оба deploy jobs SKIPPED на pull_request; Staging release gate тоже SKIPPED штатно.

Артефакт release-plan.json скачан из этого run, а не сформирован вручную. gitSha 4199aecbf3042d536191c8a0b77bede0149c11d8 — синтетический merge SHA проверки PR, не head SHA. category UNKNOWN, requiresDeployment=true, safeSourceOnly=false, reason STANDARD_RELEASE_REQUIRED.

## Почему требуется deployment

APPLICATION: .github/workflows/ci.yml, scripts/community01-integration.test.ts.
UNKNOWN: .gitattributes, ROADMAP.md и все пять файлов deploy/stream-backup (включая windows sender). DOCUMENTATION: отчёт в docs/operations.

Классификатор использует точный reviewed allowlist. Новый каталог не входит в него; ROADMAP.md не входит в documentation rule, ограниченное docs/*.md и README.md. Docker builder использует COPY . .; deploy/stream-backup не исключён .dockerignore. Поэтому нельзя утверждать, что изменения не влияют на build context, даже при отсутствии diff src/. Доминирование UNKNOWN намеренно fail-closed. Классификацию, release receipts и gate не менять.

Рекомендуемый путь: после согласования владельцем обычный merge в staging и стандартный immutable image release с точным merge SHA/digest, ручным approval и проверкой staging. Миграций PR81 нет, но исторические schema hashes проверить. Такая доставка приложения НЕ устанавливает host stream.py: это отдельное согласование. До разрешения оставить Draft, без merge. Альтернатива — отдельно спроектировать и проверить host-only isolation/allowlist в другом PR; это не быстрый способ обойти текущий gate и не часть данной приёмки.

## Положительная приёмка approve-stage

Текущий /usr/local/sbin/approve-stage прочитан, но не запускался. Он делает docker pull и прямо открывает approved.json на запись. Проблемы: неатомарная запись, нет строгого запрета неизвестного третьего аргумента, нет собственной резервной копии и явной фиксации owner/mode, проверка SHA/digest только по форме, не по образу. Negative argument test недостаточен. Успешный запуск на реальном approved.json пока NO-GO.

До окна отдельно согласовать минимальное исправление helper и провести положительный тест в изолированном каталоге с fake docker/metadata: точные SHA/digest, режим без migrate и режим migrate, исходный schemaUpgradeFrom, backup, root-owned mode 0600, атомарный replace, отсутствие изменения файла при ошибках pull/валидации/записи; неизвестный mode и лишние аргументы должны отклоняться. Не подменять release receipts.

В согласованном live-окне:
1. Зафиксировать текущие release.json/approved.json, hashes и приватные копии; подтвердить свежие PC/cloud backups и отсутствие конкурирующего deployment.
2. После штатного publish получить merge SHA и registry digest из доверенного receipt, сверить OCI revision/config identity штатным contract. Не использовать PR head вместо merge SHA.
3. Передать helper ровно эти значения; для PR81 без новых schema migrations не указывать migrate. Любое несовпадение или неготовность исправленного helper — STOP.
4. Проверить атомарно созданный approved.json, SHA/digest, schemaMigrationsAllowed=false, owner/mode; лишь затем допустить штатный SSH deploy. Записать время approval отдельно от времени deploy.
5. Проверить release.json, реальный container digest, приватную и публичную staging-приёмку, сохранность данных, mail/Reader flags, accepted retention receipt и backup readback.
6. При ошибке до старта deploy восстановить прежний approval атомарно. После начала изменения приложения использовать согласованный deployment rollback с сохранением новых записей; простой возврат approved.json не откат приложения.

Лимит job остаётся 60 минут. В предыдущем run весь workflow 51:52, deployment job 38:41, запас 21:19; значительная часть — ожидание approval. Это измерение, не worst-case гарантия. Подготовить оператора заранее; при исчерпании admission остановиться до мутации, а не обходить проверку.

## Контролируемая установка stream.py — отдельное окно

1. Сверить deployed hash 98103a7460118902b0152f96da40bfdb61107b2b4310553ebda8e2c2b7117de6 и candidate hash из PROVENANCE.json; при drift STOP. Сохранить исходник, hash, owner/mode, текущие staging release/authority markers. Не трогать production configs/timers.
2. Убедиться, что staging capture/cloud/PC delivery сейчас не выполняются, используя существующие locks. Если выполняются — дождаться их завершения; не убивать процессы. Расписание не менять без отдельного разрешения.
3. Проверить Linux offline tests и синтаксис candidate, подготовить файл рядом с целевым на той же ФС, с прежними root owner/mode. Атомарно заменить только stream-v1/stream.py. Изменения касаются общей программы, поэтому отдельно сверить неизменность production early return, pin и AST остальных функций; production generation не запускать ради теста.
4. Проверить реальный staging capture с digest из release.json, проектом/службами/volume и authority binding. Затем штатный staging cloud path: новая snapshot/generation, фактическое обратное чтение и проверки manifest/SHA. PC delivery проверить независимо; не считать повторную проверку старого архива новой доставкой. Сохранить журналы и hashes без credentials.
5. Любая ошибка — STOP и атомарный возврат сохранённого producer с прежними owner/mode; подтвердить восстановленный hash и работоспособность staging path. Не удалять успешные snapshots, старые поколения или резервные копии. Rollback producer не требует отката БД приложения.
6. Подтвердить следующий календарный цикл. Никаких forget/prune, production authority, DNS или GitHub secrets changes.

## Наблюдение резервирования и уведомлений

Повторно проверены SHA двух последних PC ZIP: 26.12 01:00:10 UTC и 25.12 13:00:10 UTC. Launcher status PASS, exitCode=0, lastSuccessUtc 26.12 01:00:10 UTC. Cloud status DIRECT_REPOSITORY_READBACK_PASS: capture completed 26.12 01:16:48 UTC, verified 01:23:14 UTC. Это чтение подтверждения уже выполненного readback, не новый restore drill. На момент проверки более нового календарного цикла нет. Предыдущий отчёт также фиксирует проверку четырёх архивов и успешный interrupted retry.

UTF-8 BOM установлен только у staging sender, offline PowerShell 5.1 probe PASS. Исторический INTERRUPTED alert delivered=true относится к периоду ДО исправления BOM. Локальные receipts не сохраняют фактически доставленный Telegram text. Поэтому кодировка реального нового сообщения НЕ подтверждена; не отправляли лишних сообщений и не запрашивали bot credentials. При следующем штатном alert владелец сверяет текст/скриншот без токенов. Инициатор 0xC000013A остаётся неизвестным; RPO бессрочно не аттестован.

## Требуют разрешения владельца

- Вывод PR81 из Draft, merge и стандартный staging deployment.
- Изменение и положительная приёмка approve-stage до его live-применения.
- Контролируемая установка candidate stream.py и запуск новых staging capture/cloud/PC readbacks.
- Любые изменения расписаний или отдельная архитектурная работа по host-only release classification.

До разрешения: без merge/deploy, без установки на VPS и изменений production. Документ и ROADMAP подготовлены в отдельной локальной ветке codex/pr81-acceptance, чтобы не менять проверенный head PR81 и не выдавать старый CI за проверку нового SHA. RELEASE HOLD сохраняется.
