# RELEASE-CLOSURE-02 — критерии, зафиксированные до новых измерений

Основа 7dd8508f4683684f7e0873309b3ff771c12cfb95; 14.12.2026. Только локальные disposable fixtures. Без forced GC, отключения GPU, изменений авторизации/CORS и игнорирования browser errors.

## WebKit
Каждый сценарий имеет свой контекст, журнал действий/запросов/ошибок и raw stack. Дополнительно одна последовательность в общем контексте — для ошибок между маршрутами. Обязательные кейсы: open/close thumbnails, fast close, chapter switch, route exit, reopen, offline/recovery, abort/retry, access withdrawal. Любая browser error сохраняется. Gate PASS: либо нет ошибок, либо минимальный независимый от reader эксперимент воспроизводит тот же native cancellation при полном доказательстве origin/status/lifecycle и неизменной авторизации. Необъяснённая ошибка или неработающий retry/показ после отзыва — FAIL.

## Память
Корпус до 60–80 файлов, отдельные fixtures с портретными, широкими и длинными страницами от ~2 до 12 MP и разными encoded sizes; максимумы действующего upload validator сохраняются. Фактические размеры/байты/SHA каждого файла входят в manifest.

Один измеряемый браузер, свой изолированный тестовый аккаунт, постоянный corpus. Отдельные повторяемые фазы: pages, vertical, webtoon, zoom/pan, thumbnails, route open/close. Не менее 30 минут основного смешанного прогона после 5 минут прогрева; три полных одинаковых цикла. Дополнительный сравнительный повтор базового кандидата, если изменяется ресурсный lifecycle. При аппаратном сбое/конфликте измерение считается невалидным, не успешным.

Сэмплы не реже 30 секунд: JS heap; renderer/GPU private commit отдельно; dedicated/shared GPU counters отдельно; canvas count и backing RGBA; createImageBitmap live count/пиксели, object URL create/revoke, наблюдаемые RAF/timer/listener/observer ресурсы. Инструментация не удерживает сами ресурсы. Никакой принудительной сборки мусора.

Критерии ограниченности после прогрева и на одинаковых контрольных точках:
- Счётчики ImageBitmap возвращаются к нулю после draw и при уходе; object URLs не остаются live; после ухода отсутствуют reader canvas и reader observers/handlers. Число декодированных canvas определяется существующим bounded window, а не длиной всего произведения.
- Последние два одинаковых цикла: медиана JS heap не растёт более чем на max(8 MiB, 15%); renderer private — max(32 MiB, 15%); GPU private/dedicated/shared — max(64 MiB, 15%). Эти допуски учитывают JS/allocator колебания и не заменяют проверку тренда.
- Устойчивый линейный рост последних двух циклов, превышающий 1 MiB/min heap, 2 MiB/min renderer или 3 MiB/min GPU, не считается plateau без дополнительного воспроизводимого контроля браузерного allocator. Одновременно сравниваются минимумы и верхние уровни одинаковых фаз, чтобы периодические reallocations не выдавать за линейный leak.
- После 60 секунд вне reader и 120 секунд idle нет накапливающихся live ресурсов. Private/GPU memory не обязана вернуться к cold baseline: allocator high-water может сохраняться. Если RAM не возвращается, но стабилизируется на повторах и live counts нулевые, это документируется как удержание allocator, не автоматически как утечка.
- Если критерии расходятся или native counters недоступны, gate остаётся OPEN; не менять пороги по результатам. Desktop PASS не заменяет обязательную физическую Android-приёмку.

## Регрессия
WHOLE/SINGLE/MULTI, verified map 96/160→97, manual/automatic and old-writer progress, historical rating/identity, Classic/Next, annotations, media authority and immutable editions. Неослабленные существующие проверки плюс затронутые E2E.

## Дополнение до начала memory measurements
Baseline-контроль: 5 минут прогрева + один полный 10-минутный цикл одинаковых шести фаз. Основной candidate: 5 минут прогрева + три 10-минутных цикла + 180 секунд idle после ухода. Gate оценивается по candidate; короткий baseline не объявляется самостоятельным plateau PASS. Контроль и candidate выполняются последовательно, без других QA-браузеров.
