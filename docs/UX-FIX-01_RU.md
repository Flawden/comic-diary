# UX-FIX-01 — замечания тестирования

## Причины и изменения

На присланных 05.12.2026 снимках заголовок главы выглядит выделенным прямоугольником. Причина в work-presentation.css: отдельный background color-mix для .wd08-heading и box-decoration-break:clone. Это постоянная подложка, заметнее на фоне hover всей карточки. Убрана только эта подложка и её padding; оформление карточки, focus-visible и независимых кнопок сохраняется. user-select не менялся; глобального запрета копирования нет.

В AccountEmailVerificationForm submit выполнял form.reset **до** HTTP результата, поэтому неверный код, 429/503 или потеря ACK стирали введённые данные. Теперь redeem очищается только после подтверждённого успеха. Request-форма сохраняет прежнюю очистку пароля при переходе к коду. Ошибки, locked/busy, dirty/закрытие и серверные gates сохраняются.

Библиотеки OTP здесь нет: существовали обычные text inputs. Введён один общий OneTimeCodeInput для активации, подтверждения в профиле и восстановления пароля. Он остаётся одним native полем с нормальными Backspace/Delete/редактированием и paste, autocomplete=one-time-code, inputMode=text, без автокапитализации/автокоррекции. Вставка полного корректного 43-символьного кода убирает только внешние пробелы/переносы из письма; регистр, символы и длина не преобразуются. URL/частичный/невалидный текст не извлекается угадыванием. Длина 43/base64url/256-bit entropy и вся серверная политика неизменны. Autocomplete — подсказка браузеру, не обещание поддержки каждым устройством.

## Проверки и границы доказательства

- 9 browser scenarios: три формы × 320/390/1440 px. Реальные React-компоненты; HTTP auth перехвачен синтетическим ответом. Paste с внешними переносами, редактирование с обоих концов, неверный код/429/503/offline с сохранением значения, последующий успех и отсутствие horizontal overflow.
- Отдельный before fixture из HEAD воспроизводит очистку кода при ошибке; снимок account-390-before.png. После — account-390-after.png.
- 6 сравнений hover: Tea/Paper/Night × 390/1440, фактические исходные CSS и представительская разметка chapter card. Before подтверждает непрозрачный background заголовка; after — transparent. Проверены hover карточки, keyboard focus, независимая кнопка, обычное выделение текста. Снимки chapters-THEME-WIDTH-before/after.png.
- Typecheck, lint, production build на Next16.4.5; build использует синтетический localhost DATABASE_URL, не production. Первый build остановился из-за отсутствующего обязательного DATABASE_URL; повтор с корректной disposable-конфигурацией прошёл, требования не отключались.
- 16 crypto/policy/purpose tests подтверждают прежнюю политику. Дополнительные действующие contract tests выполняются отдельно, результат фиксируется в пакете доказательств.

Браузерная QA использует Edge/Chromium headless, Next router/link stub для изолированных форм и synthetic auth responses. Она не доказывает отправку реального письма/доставку кода, не использует production аккаунты и не выполняет запросы к VPS API. Полная production/staging acceptance и реальные iOS/Android остаются этапом отдельно согласованного релиза. Production GET без входа показывает закрытый beta gate, не подменённую «проверку всех карточек».

Команды: UX_PLAYWRIGHT_MODULE указывает установленный Playwright, UX_BROWSER_EXECUTABLE — проверенный браузер. node scripts/ux-fix-01-browser.mjs; UX_BEFORE=1 для старой формы; node scripts/ux-fix-01-hover.mjs. Скрипты сохраняют .qa/ux-fix-01, синтетические данные и безсекретные manifest JSON. Никаких изменений CI/workflow, миграций, auth crypto/TTL/лимитов или application deployment.
