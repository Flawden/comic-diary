# UX release bootstrap — кандидат, без установки

Состав: UX-FIX-01, исправление HTML pattern v-mode с браузерной проверкой,
точный allowlist host-only PR65/66 и исключение этих каталогов из Docker context.
Приложение, серверные ограничения токенов и криптография не меняются bootstrap.
S3, host receiver и ротация не устанавливаются этим релизом.

Новые host-only пути допускаются только по точным именам из принятых PR65
f8c67aa374bfc1e57952a7c47d78cf8960d5fb73 и PR66
9ba24c610ef63ee32268a3652b43fe4aea9ed6f7. Новые неизвестные файлы,
изменения классификатора, workflow, Dockerfile, зависимостей и release gate
по-прежнему требуют полного pipeline. MIXED не получает исключения.

Пять документов docs/infra-offsite перенесены побайтно из PR65: иначе смесь
DOCUMENTATION и INFRASTRUCTURE потребует полный релиз. Файл
host-only-proposal.patch внутри них — исторический материал, не актуальная
инструкция применения: его неполный allowlist не применять. Авторитетен
текущий diff deploy/ci/release_plan.py и .dockerignore.

Доказательства границы: Dockerfile не меняется; builder COPY . . получает
контекст без deploy/offhost и deploy/backup; runner получает standalone,
static, public, drizzle, prod dependencies и четыре конкретных app scripts.
Ссылки на host tooling в CI нужны для тестирования checkout и не входят
в исполняемую сборку. Native Docker context comparison и Next output traces
проверяются отдельно в release evidence, для конкретного SHA.

Порядок после отдельного разрешения: этот продуктовый RC проходит полный
staging deployment, acceptance, затем штатный staging → master и production.
Только после фактического успешного deployment обновить базу PR65, удалить
лишь дублирующий bootstrap, сохранить host source/tests/docs; проверить полный
фактический diff относительно deployed SHA. Затем PR66 обновить относительно
интегрированного PR65. Каждый новый SHA проходит обязательный CI. При UNKNOWN,
MIXED или неразвёрнутом application diff — HOLD, без дополнительного deployment.
Host установка и ротация остаются отдельным согласованием.

Сейчас PR65/66 не изменяются и не мержатся. Deployment metadata не создаётся.
Кандидат требует отдельного разрешения владельца на merge и deployment;
проверка независимой копии соседних recovery keys остаётся
OWNER_KEY_COPY_PENDING, обслуживание VPS не разрешено.
