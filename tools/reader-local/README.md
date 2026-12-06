# Локальное ядро READER-MVP

Запуск из корня worktree: `node tools/reader-local/server.mjs`.
Открыть http://127.0.0.1:18876. Сервер слушает только loopback и отдаёт пять
фиксированных статических файлов. Нет backend API, prod credentials, S3,
авторизации или запросов к VPS. Синтетические страницы создаёт TestStorage.
Для полного сброса — удалить localStorage этого origin в браузере.

Core: immutable published edition и ordered manifest с UUID/VersionId,
естественный порядок, permutation/revision check, sequential progress,
cursor отдельно и Continue по cursor, CAS/conflict, явные MARK_ALL/RESET.
UI: автоматическое наблюдение top/bottom + 1s visible dwell; это сигнал
просмотра, не доказательство внимания. Jump не заполняет пропуски.
Preview не отправляет cursor/progress. Пакеты 20/100/500 с retry ошибок.

LocalStorage содержит только синтетические manifest/assets/progress. Очередь
offline ограничена, CURSOR coalesced. На CAS конфликте запись приостанавливается;
«Продолжить» открывает актуальную позицию, старая очередь не переигрывается
вслепую. Две настоящие вкладки видят изменения через storage event; кнопка
«другое устройство» воспроизводит смену revision. Синхронизация между физическими
устройствами требует будущего существующего backend Dracoteka, здесь её нет.

Тесты: `node --test tools/reader-local/core.test.mjs`.
Browser QA: `node tools/reader-local/browser.test.cjs` (сервер должен работать).
В browser harness сейчас указан локальный bundled Playwright/Edge; для другого
компьютера эти пути следует заменить, новый dependency не установлен.
Скриншоты и results — `.qa/reader-core/`.

Ограничения: синтетические SVG только test adapter; реальные uploads не
принимаются. DOM window ленты ограничен тремя страницами, переход за окно пока
кнопкой «далее»; это известное ограничение локального прототипа. Fullscreen —
через browser API с fallback на погружение, не обещается на iOS. Zoom может
требовать горизонтального pan внутри страницы, не запрещает native pinch.
Нет production endpoint/React wiring; перенос DOM-компонентов в existing
client island после приёмки ядра, без параллельной auth/media платформы.
