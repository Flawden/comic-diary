# G4 pre-cutover: локальные исправления после CI STOP

Основание — owner approval21 декабря2026. Старый опубликованный e4f5e47 и Draft
PR75 сохраняются; новый push/remote CI/merge не выполнялись. RELEASE HOLD.

## CI HOLD и существующие контракты

Production deploy сохраняет исходные push/master/classifier predicates и имеет
дополнительный обязательный literal `&& false`. Это постоянно ложное условие,
не GitHub variable и не label exemption. Stage publish/deploy не менялись.
Существующие legacy Python и Node contract tests не редактировались. Exact G4
workflow expectations синхронизированы с этим ограниченным изменением.

В локальном изолированном Linux выполнены24 legacy CI,8 G4 и8 staging policy
tests без пропусков. Дополнительно4 Node staging contracts PASS, включая
production master-only boundary и synthetic cold PostgreSQL fixture. ESLint
изменённого TS probe и operational CJS PASS. Изначальная Windows попытка полного
legacy suite выявила host GIT_CONFIG/empty-env и POSIX ограничения; окончательный
Linux прогон не использует эти пропуски. Docker test tool не является rebuild
production image; приложение не пересобиралось.

## Нестабильный rollback snapshot

В новой локальной PostgreSQL17.11 с exact18cfe3e… image применены58 миграций
только к synthetic DB. Ни VPS, ни production/staging data не подключались.

Исходный probe воспроизвёл failure при переключении planner на index scan:
before IDs109/110/108/107, after108/110/107/109, `arrayEqual=false`, но полное
сравнение всех колонок по ID дало `valuesEqualByID=true`. Дополнительная диагностическая
assertion на изменение значений не сработала: продуктового дефекта rollback не найдено.
Исходный failure сохранён, повторными GitHub CI runs не заменялся.

Единственный test-only TS diff: registry SELECT получил `.orderBy(chapters.id)`.
Все исходные assertions и данные fixture остались байт-в-байт; проверки логического
порядка глав по sortOrder/id также сохранены. Исправление прошло5 default и5
forced-index прогонов, соседние reading/batch/series publication probes PASS.

Infrastructure gate допускает ровно этот test-файл и ровно этот bounded query
diff относительно pinned base. Любая другая правка probe, в том числе assertions,
отклоняется. Другие scripts и runtime application changes по-прежнему запрещены.
Никакие deployment receipts не создаются.

## DNS export ACL

На реальной Windows PowerShell5.1 повторный `Set-Acl` на уже protected directory
воспроизвёл `PrivilegeNotHeldException: SeSecurityPrivilege`. Это воспроизводится
и с DACL-only объектом через cmdlet; прямой .NET SetAccessControl проходит.
Следовательно проблема — не отсутствие FullControl пользователя на директории.

Exporter теперь проверяет owner=current user, отсутствие reparse point, protected
DACL и единственный inheritable FullControl ACE пользователя. Уже правильная ACL
не переписывается. Для нового/унаследованного каталога задаётся только DACL через
DirectoryInfo.SetAccessControl, без SetOwner/Group/SACL и без изменения privileges.
Неверный owner/файловый путь/postcondition — fail closed до сохранения JSON.

Проверены idempotence, owner-only protection, наследование, сохранность файлов,
отказ для file path и два повторных exporter saves с mocked GET. Реальных API/DNS
в этих тестах не было. Apex JSON+sidecar до и после совпадают; частичного www-export
до диагностики не было. Синтетические JSON находятся только в явно отдельных
offline fixture directories; их нельзя считать реальными rollback exports.

Исправленная owner-команда:

```powershell
powershell.exe -NoProfile -File "$env:USERPROFILE\.codex\worktrees\g4-dns-export-acl\comic-diary\deploy\production-migration\Export-DnsRollback.ps1" -Hostname www.dracoteka.com -ExpectedContent dracoteka.com
```

Token вводится hidden, в чат только путь результата. Apex повторять не нужно.
Connector, реальный DNS export и Nikita OAuth preflight отражаются отдельными
операционными receipts после их выполнения; локальный тест не подменяет remote CI.

Доказательства — `g4-precutover-fixes/*`. Новый локальный SHA/diff предоставляется
для отдельного согласования push. Production settings, DNS, authority и timers
не менялись, Reader OFF, candidate1.0 не затрагивался.
