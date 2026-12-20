# Минимальная инфраструктурная ветка G3

Base: `00d058a2dc6e6774a0527986a24029523e636033`.
Branch: `codex/g3-ci-adoption-20261219`, отдельный worktree g3-ci-preflight.
Рабочая продуктовая ветка codex/g3-staging-20261219, её ef48ba9 и несохранённый
локальный workflow patch оставлены без изменений. Cherry-pick/merge всей этой
ветки запрещён: там156 отличающихся функциональных файлов относительно live stage.

Изменения ограничены новым deploy/staging-migration contract, его OCI verifier,
LF policy и двумя операционными инструкциями. src/public/drizzle/scripts,
зависимости, Dockerfile, Compose приложения и Next config идентичны base.
Live image остаётся `sha256:f57583fa2f97a97e97c939dd13785de4bb20533d5a557df30a5ec7da20c1a046`.
Локальных app/Docker builds, seed, schema migrations или удаления backups не было.

## Workflows: ровно два файла

* `.github/workflows/ci.yml`: новый validator/promotion path; шесть contract tests;
  временное исключение staging из Publish immutable image. Старый classifier не
  изменён/не ослаблен. Production deploy job идентичен base. Для master условие
  publish эквивалентно прежнему; **merge в master запрещён**, он может запустить
  прежний production pipeline. Это не ветка для production PR.
* `.github/workflows/staging-migration-preflight.yml`: staging-push/manual,
  environment staging, только contents:read; общий lock comic-diary-staging;
  фиксированные текущие app SHA/digest; проверка нового endpoint/user/port;
  только SSH probe и строгий receipt validator. Ни build, ни deploy, ни запись
  deployment metadata. До замены staging parameters ожидаемо отказывает до SSH.

Во время migration hold staging publish пропущен, обычный deploy-staging также
пропускается по dependency publish. Требуемые Verify, Windows backup client,
PostgreSQL release checks не отключены. CI disposable DB checks — не изменения
живой схемы. Новый migration PASS **не означает** выпуск infra commit как версии
приложения. Promotion exact-SHA/tree gate сохраняется; с image00d и другим HEAD
продвижение новой версии в master не должно стать зелёным. Снятие hold и future
image root approval — отдельное решение после миграции.

## Совместимость и локальные проверки

Readonly GitHub API: environment staging допускает только branch staging.
Branch protection: strict checks Verify/Windows backup client/PostgreSQL release
checks, enforce_admins=true. Названия checks сохранены. Новый job их не заменяет.
Workflow_dispatch UI может отсутствовать, пока workflow не зарегистрирован на
default branch; не добавлять его в master ради кнопки. Основной trigger —
согласованный push/merge **только staging**, branch policy ему соответствует.

Локально:6 security/promotion tests PASS; YAML parses; production deploy job и
trusted classifier структурно равны base; stage publish блокирован; preflight
не содержит build/deploy и не пишет deployments; app diff0; diff whitespace PASS.
Полноценные GitHub checks, Windows CI runner и remote environment dispatch пока
не запускались: нет разрешения push. Локальная проверка не заменяет их PASS.

## Безопасный порядок будущего применения — требует разрешения

1. Повторно закрепить staging head00d и policies. Если staging ушёл вперёд — STOP,
   перебазирование/review по новым данным, не force push. Master не затрагивать.
2. Разрешить push только минимальной codex-ветки; на этой ветке нет publish/deploy
   triggers, выполнить реальные три required checks. PR направить только staging.
3. До merge проверить diff и оба workflow: stage hold присутствует. Дождаться
   завершения старых staging jobs; не выключать общий CI workflow production.
4. Отдельно согласовать merge в staging. После merge Docker publish/deploy stage
   заблокированы; preflight отказывает, пока параметры указывают старый endpoint.
   Не обходить этот отказ/branch policy ради зелёного статуса.
5. Только в согласованном staging-only cutover barrier заменить пять параметров
   через private stdin, production параметры не менять. Новый preflight должен
   подтвердить **существующий** image00d и host hashes. Drain queued старых jobs:
   они используют прежний workflow и не защищены новой строкой hold.
6. Public route/write fence/final data copy — отдельный runbook/разрешение.
   После переключения stage backups2/day, PC/cloud retries/quota70%/85%/Telegram
   остаются обязательствами; timers сейчас не активировать. Production cloud и
   Nikita2TB отдельно. Не выполнять forget/prune.

Серверные файлы в этой ветке соответствуют уже подготовленному G3 контракту;
дополнительных установок на VPS сейчас не делалось. Cloudflare инструкции:
[G3-CLOUDFLARE-OWNER.md](G3-CLOUDFLARE-OWNER.md).
RELEASE HOLD активен. Push/merge/DNS/Secrets/production изменений нет.
