# Rollback readiness — ограниченная проверка и проект восстановления истории

05.12.2026. Только анализ и проект для отдельной приёмки. RELEASE HOLD остаётся.

## Что подтверждено

Один ограниченный запрос существующих production deployment records (до 100,
фактически **2**), их statuses, принятый инвентаризационный отчёт и существующий
manifest семи архивов. Нового исследования пяти legacy images не проводилось.

| Роль | Revision | Registry manifest / локальная идентичность в inventory |
|---|---|---|
| P: текущий production | 02190952774e1a0cb9c37d66951adcb98c130008 | sha256:59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c |
| R: подтверждённый предыдущий | 85a562c1c0e1a30bab6de2d3a0a417a7188b5b8c | sha256:41e65ac0634e68461d77abd0f7a31c802fee2f170667d3f4a64ef061138f978b |

Оба имеют реальные принятые receipts и успешные deployment statuses.
Live schema fingerprint обоих окружений:
`7179ea8dd80a390b808abbb9f42e944ff9b4ec0301e61571cf73593e767bb1f4`.
Штатный план подтверждает P и R, других подходящих production receipts нет.
CRC/SHA/manifest/config/layers семи исторических архивов подтверждают целостность,
но не восполняют отсутствующее доверенное доказательство deployment и schema.
**LEGACY ADOPTION BLOCKED. Поиск прекращён. Все пять образов сохранить.**

## Разделение требований — уточнение предыдущего preflight

- `deploy/disk-guard/retention_policy.py: PREVIOUS.production=2` — условие
  безопасной **очистки**. При недостатке план ставит
  INSUFFICIENT_SCHEMA_COMPATIBLE_ROLLBACKS и ENVIRONMENT_FAIL_CLOSED,
  защищая собственные production images от удаления.
- `retention_runtime.execute()` использует такой план для удаления.
  Это не вызов deployment gate.
- `deploy/staging/promotion.py` требует точный staging→master tree, успешный
  staging deployment и свежий ограниченный probe; количество старых production
  образов не проверяет. Остальные обязательные CI/branch protections сохраняются.
- Workflow publish → deploy → smoke → `release_receipt.accept` получает
  **новый настоящий receipt только после реального принятого deployment**.
  Ни prepare, ни accept не требуют заранее иметь два предыдущих образа.
- В установленном `/usr/local/sbin/comic-diary-deploy` нет обращения к
  requiredPrevious/retention_policy/retention_service. Его SHA совпадает с
  принятым preflight; выполняется штатный best-effort application rollback.
  Ни исходники, ни установленный gate не менялись.

Следовательно, технического замкнутого круга в CI нет. Предыдущий отчёт слишком
широко трактовал warning очистки как deployment prerequisite. Решение владельца
HOLD и требование безопасной подготовки при этом не отменяются. Disk headroom
остаётся самостоятельным ограничением. Этот документ не даёт разрешения на выпуск.

## DRAFT: безопасное формирование истории при следующем нужном продуктовом релизе

Никакого отдельного deployment ради количества receipts. Возможный N — реальный
принятый UX release PR69, только после расширения VPS, повторного budget/preflight
и **отдельной приёмки этой процедуры и разрешения владельца**.

1. Зафиксировать точные P/R, repo/registry manifest/platform/config digest,
   OCI source/revision, реальные receipt IDs/statuses и текущий schema fingerprint.
   Не смешивать registry digest с config digest. Проверять все поля штатным
   валидатором, не создавать или редактировать исторические receipts.
2. Подтвердить независимые PC/cloud V1 backup для актуального поколения и
   соответствующего manifest SHA; проверить Recovery Kit. OWNER_KEY_COPY_PENDING
   для соседей остаётся отдельно до подтверждения. Dracoteka backup не заменяет
   полный VPS snapshot/резервирование соседних проектов при upgrade.
3. Предусмотреть независимые точные архивы P и R с SHA/config/layers и привязкой
   к настоящим receipts. Если таких архивов нет — создать их только по отдельному
   разрешению, передавая поток на ПК, без большого server intermediate. Ничего
   не удалять. Не обещать, что нынешние legacy архивы являются P/R.
4. Из актуального независимого backup восстановить отдельный PostgreSQL17 и
   media в изолированной среде. Для P и R использовать отдельные восстановленные
   экземпляры, network isolation, без реальных mail/notifications/jobs, без
   доступа к production. Проверить migration journal/hash, readiness, основные
   чтения DB/media, права UID/GID и восстановление. Это **не выполнено заново**
   в данном read-only этапе и требует отдельного согласования действий.
5. Проверить, что N не меняет schema и не требует несовместимых миграций.
   PR69 сейчас не содержит drizzle изменений; это статический факт, не замена
   проверки опубликованного N manifest/schema и реального staging acceptance.
   Любое schema расхождение — HOLD, не считать старые P/R совместимыми автоматически.
6. После разрешения выполнить один штатный продуктовый staging → master →
   production цикл с CI, backups и smoke. Не обходить ни один gate. При сбое —
   штатный rollback к P; DB восстановление отдельно, с признанием возможной
   потери новых записей, только по принятой recovery процедуре. R — второй
   уже проверенный путь, не повод переключать production демонстрационно.
7. Только после настоящего успешного N и реального accepted receipt провести
   read-only retention audit с live schema. При неизменной схеме ожидается:
   current=N, previous=P и R. Это логическая модель, не созданные future receipts.
   Требование **current + 2** не меняется ни на одном этапе. До его выполнения
   production cleanup остаётся fail-closed штатно. Если receipt отсутствует,
   history refresh не работает или count не равен 2 — BLOCKED, без усыновления legacy.
8. Сохранить реальные evidence и итоговый budget. Только затем возвращаться
   к обычной последующей source-only интеграции PR65→PR66 с реальными deployed
   SHA и полными diff. UNKNOWN/MIXED — HOLD; host installation не подразумевается.

## Диск и обслуживание

FI-RZ-2 — основной уже выбранный путь. Существующий maintenance plan сохранён
в `INFRA-SPACE-FINAL-REVIEW-2026-12-05/DISK_EXPANSION_PLAN_RU.md` и соседнем
VPS recovery runbook. Ничего в нём автоматически не исполняется.
После разрешённого расширения заново измерить free/разметку/filesystem и
release peak: два новых app images и временные pull/content resources, backups,
migrations, rollback archives/дополнительный доверенный image при необходимости.
В имеющихся records дополнительного доверенного кандидата для pull сейчас нет.
Не кредитовать очистку пяти legacy или ручное сокращение backups.
