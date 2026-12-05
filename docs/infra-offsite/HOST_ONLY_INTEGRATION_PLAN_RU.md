# PR #65: host-only интеграция без отдельного deployment

Статус: **предложение, не применено**. Active classifier, .dockerignore, workflows,
branch protection и VPS не изменены. Merge PR #65 пока запрещён владельцем.

## Подготовленное разделение

[host-only-proposal.patch](host-only-proposal.patch) содержит будущие изменения:

1. Исключить весь `deploy/offhost/` из application Docker build context.
   Существующий Dockerfile имеет COPY . .; простого изменения category недостаточно.
   Поиск текущих src/scripts/package/Dockerfile не обнаружил runtime/import
   зависимости от offhost. CI тестирует эти файлы из checkout вне app Docker.
2. Внести **точный список рассмотренных имён**, без wildcard Python/PowerShell,
   в HOST_FILES. Неизвестные/новые пути, shadow-модули json.py/urllib.py — UNKNOWN.
3. Дополнить EXCLUDED: отсутствие исключения в head context fail-closed останавливает
   source-only. Сохранить запрет negation .dockerignore и trusted-base classifier.

Патч — материал review. Он не загружается действующим CI и не меняет результат
UNKNOWN/full текущего PR. Даже если его применить в PR, изменение classifier и
.dockerignore остаётся APPLICATION/full по **старой trusted base**, без самообхода.
Host source merge никогда не устанавливает host-скрипты.

## Порядок внедрения

- Дождаться **следующего отдельно согласованного продуктового релиза**. Включить
  reviewed classifier/context patch и соответствующие тесты в этот release, через
  feature → staging → acceptance → master и стандартный CI/deployment. Не создавать
  искусственный релиз только ради этой задачи и не выполнять его без разрешения.
- До bootstrap добавить actual CI matrix: exact host files, unknown/new paths,
  rename/delete, mixed, Dockerfile/deps/workflow/migrations/classifier, missing
  exclusion/negation, incomplete diff, actual-deployed ancestry. Сохранить текущие
  security regression tests, mandatory checks, full verification и branch protection.
- После успешного bootstrap актуализировать PR #65 относительно новой staging,
  убрать только уже интегрированные дубли. Полный Git diff и сравнение с **actual
  deployed SHA**, а не Git master, должны дать source-only. Если не дают — стоп.
- Провести актуальный CI, merge staging, затем штатный source-only promotion master.
  Доказать, что publish/deploy/SSH jobs не запускались, deployment records и actual
  deployed SHA остались прежними, Git SHA учитывается отдельно.
- Установка на ПК и host receiver/Keeper остаётся отдельной контролируемой процедурой
  и отдельно согласуется. Никакого автоматического apply patch/installer на VPS.

## Подготовленные проверки предложения

Патч проверяется в отдельном временном Python module, без изменения working policy.
Запускается весь существующий deploy/ci/test_release_plan.py против будущей копии,
плюс exact host allowlist и negative matrix (неизвестные пути/shadow modules,
Dockerfile/.dockerignore/workflows/deps/migrations/classifier). На Linux прошли все 24 существующих теста без skips и дополнительная negative
matrix; результат записан в локальный sanitized test report. Первоначальный запуск
на Windows упёрся в platform-specific POSIX/Git fixtures, поэтому полный suite
проверен в изолированном Linux-контейнере, тесты не отключались. Это тест предложения, а не утверждение, что
оно уже установлено или принято.

Перед будущим применением patch нужно заново сверить список файлов и актуальную
базу. Если приложение начнёт зависеть от offhost, пересмотреть исключение и
классифицировать затронутые изменения full. Не ослаблять действующий allowlist.
