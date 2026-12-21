# Production Cloudflare preflight — инструкция владельцу

До отдельного разрешения **не менять DNS, public hostnames/routes, старый общий
Tunnel dracoteka-prod6af8667b-ccfd-439f-b58e-c6946a11edb5 или staging Tunnel**.
Ниже — подготовка нового отдельного connector, не переключение сайта.

1. Cloudflare Dashboard → dracoteka.com → DNS → Records. Для apex и www (если
   существует) зафиксировать Record ID, type/name/content/proxied/TTL и settings.
   В Zero Trust → Networks → Tunnels → dracoteka-prod зафиксировать каждую
   production hostname/service/additional settings. Сохранить redirects,
   SSL/TLS mode, Access/WAF policies. Отсутствие www тоже зафиксировать явно.
   Не предполагать, что www указывает прямо на Tunnel: он может быть CNAME apex.
2. Zero Trust → Networks → Tunnels → Create tunnel → Cloudflared → отдельное
   имя `dracoteka-production-new-vps`. **Public hostname не добавлять.** Сохранить
   UUID. Существующие connector/маршруты не изменять.
3. На домашнем ПК запустить Windows PowerShell5.1:

   ```powershell
   powershell.exe -NoProfile -File "C:\Users\Atell\.codex\worktrees\g4-production-infra\comic-diary\deploy\production-migration\Save-TunnelToken.ps1"
   ```

   Ввести только token нового production Tunnel в hidden input. Скрипт создаёт
   CurrentUser DPAPI, owner ACL, без overwrite существующего файла. Передать
   ассистенту **только UUID и выведенный путь**, не token/его содержимое/команду
   установки со встроенным token. Connector подключается на новом VPS только
   после проверки этих данных; identity/UUID, authenticated handshake и restart
   проверяются без public route. Service будет читать root-only token file.
4. Для read-only rollback export создать временный scoped token: Zone DNS Read
   только dracoteka.com. Его значение вводить только в hidden input формы.

   ```powershell
   powershell.exe -NoProfile -File "C:\Users\Atell\.codex\worktrees\g4-production-infra\comic-diary\deploy\production-migration\Export-DnsRollback.ps1" -Hostname dracoteka.com
   ```

   Default expected content — старый Tunnel6af8667b…cfargotunnel.com; сначала
   сверить с Dashboard. Если actual mapping другой — STOP, не подгонять DNS.
   Для существующего www повторить с `-Hostname www.dracoteka.com`; если Dashboard
   показывает CNAME apex, добавить `-ExpectedContent dracoteka.com`. При ином
   типе/маршруте — STOP для проверки, не менять его для прохождения формы.
   Форма выполняет только GET, сохраняет полный record и SHA256, печатает HTTP,
   numeric CF errors и mapping booleans без API token/headers/raw error body.
5. Передать только пути JSON. Требуется COMPLETE/PASS/HTTP200/apiSuccess=true,
   matchingRecordCount1 и все mappingChecks=true; dnsWriteAttempted=false.
   Ассистент проверит JSON/hash; владелец независимо сохранит и прочитает копию.
   Новый Tunnel token добавить в защищённый Kit и проверить independent recovery.

После approved window ассистент остановится перед маршрутом и даст точные
production-only значения, подтверждённые этими экспортами. Предварительный
новый service — http://127.0.0.1:18082; **не устанавливать его сейчас**.
Текущий staging использует18085 и другой UUID — их не трогать.

На переключении редактируется существующая DNS запись с сохранением Record ID,
proxied/TTL/settings, target нового UUID.cfargotunnel.com. Apex/www обрабатываются
согласно зафиксированному mapping, не автоматически одинаково. Старые routes
не удаляются. Rollback DNS выполняется из export только после остановки нового
writer и сохранения/обратного переноса новых данных: одного возврата CNAME
недостаточно. Временный DNS Read token отозвать после подтверждения пакета;
постоянный connector token не отзывать, пока он нужен действующему Tunnel.
