# Ограниченный транспорт квитанций — план, не установка

INFRA-OFFSITE-01, 03.12.2026. **Требуется отдельное согласование.** Ни SSH,
ни sudoers, ни receiver/Keeper на VPS этим документом не изменяются.

## Контракт

Использовать существующую выделенную backup identity, без shell/forwarding/PTY.
Сейчас forced command разрешает только list/get; это остаётся до согласования.
Предлагается добавить ровно одно имя `receipt`, без shell-композиции и свободных
аргументов. Оно запускает фиксированный root-owned wrapper по абсолютному пути,
с фиксированным пустым списком аргументов и очищенным окружением. Новый порт,
сервис публичного HTTP, новый unrestricted key и пароль root не нужны.

Транспорт читает из stdin один JSON до 16 KiB, максимум 10 секунд, без trailing
второго объекта, duplicate keys или произвольных полей. Никаких путей, executable,
environment, Python modules, URL, shell strings или имени файла в запросе.

| action | Разрешённые данные | Результат |
|---|---|---|
| challenge | latest backup ID; pc/cloud; один из двух pinned storage ID | nonce и срок 2 часа, ожидаемый server manifest SHA |
| accept | signed envelope строгой схемы | ограниченный ACK либо фиксированный reject enum |
| status | latest backup ID | только pc/cloud state и даты, без содержимого backup |

Непривилегированный dispatch не имеет root shell. Если чтение backup metadata
требует root, sudoers разрешает **только этот wrapper без аргументов**, не Python,
не произвольную CLI receipt_receiver.py, не env, не install/systemctl.
Wrapper повторно проверяет схему и scope, не доверяя SSH dispatch. Реализацию
этого wrapper и sudoers нужно отдельно предъявить до установки; сейчас их нет.

## Защита

- Разрешён только актуальный успешный server backup. Манифест вычисляется из
  существующего exporter, пути не принимает. Используются установленные
  root-owned, non-writable modules и безопасный import path.
- Подпись OpenSSH Ed25519: отдельный namespace, публичный signer pin на VPS.
  Crypt password/OAuth/private signing key на VPS не переносятся.
- Nonce привязан к backup/manifest/location/storage; одна атомарная транзакция
  ledger под lock. Два фиксированных канала, нет произвольных файлов от клиента.
- Новый challenge возвращает тот же действующий nonce. Перед установкой добавить
  rate-limit/cooldown на новый challenge и лимит параллелизма; BUSY не считать
  FAILED или успешным подтверждением. Защита от дискового/log flood.
- Проверка timestamp: не старше 36 часов, future skew до 5 минут, проверка после
  выдачи challenge; nonce живёт 2 часа. Новый nonce требует новой полной проверки.
- Идентичный retry возвращает прежний ACK без новой даты и не погашает следующий
  challenge. Ответ потерян после записи — outbox повторяет тот же envelope.
- FAILED/UNKNOWN/STALE остаются отдельными; отсутствие доставки нельзя обозначать
  VERIFIED. Keeper не обновляет send-state при ошибке уведомления.
- Ошибки фиксированные, без body, URL, exception text, email и пользовательских
  данных. Метрические labels только enum. Штатный audit имеет bounded rotation.
- Любой пользователь с украденной backup signing identity может ложно заявлять
  о проверке: это граница доверия, не обещание защиты от скомпрометированного ПК.

## Отдельное согласование установки

Предъявить exact diff/hash каждого host-файла, public policy, signer pin,
sudoers/forced-command изменения и read-only preflight locks/timers/backups/места.
Установку проводить управляемым installer с default OFF, атомарно и с проверкой
прав. Существующий list/get не ломать и ключи не перевыпускать.

Перед включением проверить malformed/oversize/slow/multiple JSON, invalid signer,
wrong backup/storage, expired/future nonce, replay, lost ACK, конкурентные запросы,
rate-limit, невозможность `;command`, newline, substitutions и произвольных путей,
ledger tampering, рестарт/boot lock и secret-free diagnostics.

Включить сначала bounded PC receipt, затем cloud receipt после реального полного
read-back. Контроль через root-local status и действующий канал Keeper. App,
Retention v2 и offHost destructive gates не менять. Снятие доступа к транспорту
не должно останавливать BackupPull/backups и не должно удалять облачные копии.

Реализация INFRA-OFFSITE-01-RECEIPTS подготовлена 04.12.2026: фиксированный
wrapper/sudoers, строгий stdin JSON, rate-limit, bounded state/audit, PC client,
транзакционный OFF-only installer и rollback. На VPS и в действующий BackupPull
эта версия не установлена. Детали, границы доверия, матрица проверок и порядок
отдельной приёмки — [RECEIPTS_IMPLEMENTATION_RU.md](RECEIPTS_IMPLEMENTATION_RU.md).
