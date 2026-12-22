# CUSTOMER-REQUIREMENTS-AUDIT-01 — итог локальной сверки

Дата: 14.12.2026. База: `b1ddc8ce72e8976b32614086dec3418e7e7c298f`.
Ветка: `codex/customer-requirements-20261214`. Classic/Next и принятый функционал сохранены.

## Результат

В корне создан `CUSTOMER-REQUIREMENTS.md`: 61 уникальный ID с источником/датой, последующими изменениями, итоговым поведением,
реализацией, тестированием, публикацией, доказательствами, необходимостью согласования и приоритетом.
Отдельно обозначены отменённая высокая иллюстрация WHOLE, предложение порога оценки после пяти глав и 11 отложенных направлений.
Сырые личные сообщения из Telegram, учётные данные, коды и ключи в Git/доказательства не копируются.
Даты, которые не удалось подтвердить, не выдаются за установленную историю. Все deployed статусы UNKNOWN/HOLD.

Исправлены три подтверждённых расхождения:

1. Удалено скрытие SCHEDULED. Ожидаемые главы остаются в оглавлении, но не получают ссылки/контролы чтения.
2. В карточку передаётся реальный `releasedAt` и выводится `<time>` в московском часовом поясе. Неизвестная дата не выдумывается.
3. WHOLE-иллюстрация ограничена 240 px на ПК / 160 px на телефоне. Сцены по прогрессу, picture-варианты,
   ручной ввод страниц, внутренний cursor и внешние ссылки сохранены. Изображения не перерисовывались.

Два прежних browser scripts больше не требуют отменённый checkbox: вместо него проверяют отсутствие контрола, видимость SCHEDULED,
недоступность чтения и сохранение ручного состояния томов при поиске/очистке. Проверки доступа/данных не ослаблены.
Workflow CI, branch protection и release gates не менялись. Полный удалённый CI не запускался и не объявляется пройденным.

## Пробелы, требующие приёмки

| Пункт | Факт |
|---|---|
| Комментарии к отдельной странице | MISSING. Общие обсуждения главы и личные page notes не подменяют эту функцию. |
| Полные рецензии на главы | UI использует score-only управление, но legacy review API допускает chapter body. Требуется отдельное решение о новых записях и сохранении истории. |
| Возрастная фильтрация | Возраст хранится/редактируется, общего пользовательского фильтра каталога нет. |
| Корзина и восстановление | Архив главы сохраняет отметки; полного trash/restore произведения не найдено. |
| Изображения ПК/телефона | WHOLE scenes desktop/mobile/wide есть. Две общие coverUrl для каталога — нет. |
| Свои фоны | BannerUrl/сцены произведения доступны; глобальная загрузка пользовательского фонового оформления не подтверждена. |
| Checklist | Есть мастер/валидация и «Всё готово?», полноценный field checklist требует уточнения. |
| Реальные внешние URL | Локальные маршруты/тип/target/guards проверяются, фактическая доступность чужих сайтов UNKNOWN. |

Эти пробелы не превращены разработчиком в новые условия 1.0; приоритет определяет владелец.
Новые подсистемы не реализовывались. Старые roadmap сохранены.

## Проверки

- Production-mode build/TypeScript PASS; source lint: 0 errors, 2 прежних warnings.
- Полный Windows unit suite: 419/421. Два прежних filesystem POSIX случая — Linux storage suite 7/7 PASS; защитные проверки не менялись.
- PostgreSQL17, отдельная tmpfs БД в network namespace без внешней сети/публикации DB порта:
  appearance migration 1/1; appearance service 12/12; reviews 25/25; lifecycle 1/1; activation 34/34;
  legacy verification/recovery 31/31; presentation service 14/14; presentation/whole migration 2/2; teahouse migration 1/1.
- Новый `scripts/customer-requirements-migration.test.ts`: 0057→current + replay, исторические колонки всех public таблиц,
  registry hashes, synthetic avatar/frame grant/selection, old reading marks, scores, reviews, comments, WHOLE/SINGLE/MULTI/SPECIAL,
  settings/sources. После upgrade работают старые SQL-записи canonical registry. Award revision прежний, повторных award events нет.
- Это совместимость схемы и SQL-контрактов; старый production image в этом этапе не запускался, production rollback readiness не доказана.
- Оригинальный PNG рамки найден локально: 1 107 265 bytes, SHA-256 `ecc38dc50b62b091baf6a4d475b3d712a7e04ec68d00df4952d7647ae3dffb58`.
  Release WebP SHA-256 `419a795e8eb914de5f7a7efd86bf1396b712c2c65690c153fcad8b704eae2011`.
  Декодированные RGBA пиксели полностью совпадают. Реальных наград не выдавали.
- 12 UI-сочетаний Chromium/Firefox/WebKit × Classic/Next × 390/1440: planned visible/inaccessible, date visible, compact WHOLE/manual fields PASS; pageerrors=[].
- 27 code-form сценариев: реальные React формы с mock POST/router, v-mode validity, дефис/подчёркивание, недопустимые символы,
  редактирование, вставка, ошибки/429/offline/disabled не стирают код, успех очищает форму. Нативный clipboard ОС/физический Android не заявлены.
  Для Firefox synthetic ClipboardEvent требуется явный тестовый clipboardData: браузер обнуляет недоверенный payload; код приложения не менялся.
- Первое тестовое окружение activation не разрешило динамический `next/server` без расширения в Node ESM; повторный bundle с alias
  на реальный `next/server.js` прошёл 34/34, без изменения исходных тестов и продуктовой защиты.

Полный fresh browser CRUD записок, полный create/publish всех административных сущностей, 768/1920 и физический Android остаются
отдельными проверками. Нет оснований объявлять весь продукт готовым или выпускать его по результатам этого аудита.

## Инструкция и ограничения

`docs/guides/OWNER-CONTENT-PUBLISHING.md` — короткая инструкция WHOLE/SINGLE/MULTI с тремя снимками реальной локальной админки.
В ней явно различаются публикация редакции и карточки, preview/читательский progress, внутренний и внешний источники,
проверенная пагинация и простое совпадение количества страниц.

VPS, рабочие БД, backup V1, receipts, Keeper, Disk Guard, Retention v2, PR69/70, master/stage не изменялись.
Никаких purchases/S3 credentials/merge/push/deployment/production migrations. RELEASE HOLD и OWNER_KEY_COPY_PENDING сохраняются.
