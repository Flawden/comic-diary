# Cloudflare: действия владельца без переключения сейчас

Нужен аккаунт, которому принадлежит dracoteka.com. Браузерную автоматизацию не
используем. Существующий общий Tunnel не редактировать и его token не копировать.

## 1. Зафиксировать старый маршрут

В DNS → Records найти точную запись stage.dracoteka.com. Сохранить: record ID
(если показывается), тип, name, полное target/content, proxy status, TTL,
comment и routing/load-balancer/Worker настройки, если присутствуют. Не выводить
IP владельца/credentials в чат. DNS export сохранить локально в закрытой папке.

Networking → Tunnels (в старом интерфейсе Zero Trust → Networks → Tunnels):
найти Tunnel UUID из target `UUID.cfargotunnel.com`. Сохранить account ID,
Tunnel name/UUID, тип remotely/local managed, Healthy/connector IDs, service
старого stage ingress, HTTP Host Header, originRequest/TLS, Access policies,
path rules и порядок/catch-all. Отдельно отметить другие hostnames общего
Tunnel — их не менять. Секреты, install command и token в скриншоты не включать.
Если target не Tunnel CNAME или есть Worker/LB/несколько origins — переключение
останавливается до разбора. Не делать вывод о mapping только по публичному DNS.

Можно прислать несекретные account ID, старый UUID, target и параметры ingress.
Полный export/конфигурацию сначала проверить на credentials и хранить приватно.

## 2. Создать отдельный Tunnel

Создать Cloudflared Tunnel с именем `dracoteka-staging-new-vps` в том же аккаунте.
Записать новый UUID. На шаге установки connector получить token нового Tunnel.
**Не запускать предложенный install command** на старом сервере/ПК; connector
установит агент только на новом VPS. Не добавлять Published application route,
Public hostname, DNS record или private network route. Пропустить/закрыть шаг
публикации после создания Tunnel. До установки connector статус Inactive нормален.
Если wizard не позволяет закончить без hostname, остановиться и сообщить название
шага; фиктивный/временный публичный hostname не создавать.

## 3. Сохранить и передать credentials

В новой подтверждённой KDBX создать запись `14 — G3 staging Cloudflare Tunnel`:
Password = только новый connector token; User Name = новый UUID; Notes = account ID,
имя, отдельный staging scope, текущий статус «маршрут не переключён».
Сохранить новую версию зашифрованной KDBX независимо, прежнюю копию сохранить.
Мастер-пароль и token не присылать в чат. Подтвердить независимое сохранение отдельно.

Для передачи на VPS запустить в своём Windows PowerShell5.1:

```powershell
powershell.exe -NoProfile -File "C:\Users\Atell\.codex\worktrees\g3-ci-preflight\comic-diary\deploy\staging-migration\Save-TunnelToken.ps1"
```

В скрытый prompt вставить только token, не весь docker/install command.
Скрипт сохраняет CurrentUser DPAPI ciphertext с закрытым ACL. Прислать только
путь, который напечатает скрипт, и несекретный новый UUID. Агент раскроет DPAPI
только в локальном процессе и передаст token по уже доверенному SSH через stdin,
без argv/stdout/logs/Git. На VPS: отдельный service user без shell/sudo/Docker,
root-owned secret directory и token-файл с доступом только сервису; token-file,
не token в ExecStart. Credentials дополнительно escrow в encrypted staging
Restic и сверка readback, оригинальный Kit не заменяется автоматически.

## 4. Проверить connector до hostname switch

После получения данных агент установит проверенный pinned cloudflared только на
новом VPS и отдельную службу. Не запускать второй connector старого общего
Tunnel. Проверить соответствие нового UUID, успешный authenticated handshake,
зарегистрированные connections, restart policy, исходящие7844/443 и отсутствие
новых публичных listener ports. Сервисные logs должны скрывать credentials.

В Dashboard владелец подтверждает Healthy именно нового UUID. Без опубликованного
hostname это доказывает Tunnel connectivity, но не end-to-end DNS/app routing.
HTTP/TLS/BasicAuth нового приложения проверяются через SSH loopback18084/18085;
входящие80/443 на VPS не открываются. Проверка публичного приложения будет после
отдельного согласованного cutover. Catch-all404 до добавления ingress нормален.

## 5. Позднейшее переключение — отдельное разрешение

Сначала CI/deployment barrier и staging-only write fence, final DB/media snapshot,
проверка final restore на новых volumes, старый writer остаётся остановленным.
Production/общий Tunnel сохраняются. Целевой ingress нового отдельного Tunnel:
hostname stage.dracoteka.com, service `http://127.0.0.1:18085`, catch-all404,
Host сохраняется stage.dracoteka.com, visitor protocol HTTPS. BasicAuth остаётся
в Nginx для всех путей. Перенести необходимые stage-only Access/origin параметры.

Настройка ingress и смена DNS — разные операции. Dashboard Published application
может создавать DNS автоматически: **сейчас этот Save не выполнять**. В окне
сначала проверить показанный diff. Если UI предлагает удаление/перезапись старого
DNS или не позволяет сохранить ingress отдельно, остановиться: подготовить
scoped Tunnel API configuration без DNS Edit, а существующую stage DNS запись
поменять отдельной подтверждённой операцией на `NEW_UUID.cfargotunnel.com`,
сохранив proxy/TTL и её прежнее значение. API token для этого — отдельный секрет,
не connector token; не создавать его заранее без необходимости.

После переключения проверить HTTPS, BasicAuth401/200, canonical origin,
реальный вход/запись/повторный вход и единственного writer. Читалка остаётся OFF.
Только затем отдельно активировать staging backup authority/timers/delivery.

Откат до новых записей: новый writer закрыт → вернуть старый stage DNS/ingress
и старые пять GitHub parameters → проверить маршрут → открыть старый writer.
После новых записей: сначала закрыть новый writer, согласованно перенести его
DB/media обратно в новые volumes старого stage и проверить, затем вернуть маршрут.
Простой DNS rollback после новых записей недопустим: он потеряет эти записи.
Никакие старые volumes, Tunnel или backups не удалять.

Официальные API: [чтение конфигурации](https://developers.cloudflare.com/api/tunnels/config/methods/get/),
[создание Tunnel](https://developers.cloudflare.com/api/tunnels/methods/create/),
[connector tokens](https://developers.cloudflare.com/tunnel/reference/tunnel-tokens/).
Серверная установка/handshake ожидают данных; публичный cutover не разрешён.
