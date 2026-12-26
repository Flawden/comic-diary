# Потоковый backup producer: зафиксированный исходник

Источник найден в сохранённом Recovery-пакете 22.12; его stream.py байт-в-байт совпадает с серверной копией stream.py.before-release-pin. PROVENANCE.json фиксирует исходные, текущий серверный и локальный SHA-256. Секреты и рабочие архивы не включены.

На VPS код расположен в `/opt/dracoteka-backup/stream-v1/stream.py`. Зависимости `restic_worker`, `producer`, `v1_backup` берутся из существующего `/opt/dracoteka-backup/tools`; production использует существующий backup_adapter. Этот каталог не является новым installer и не заменяет полный Recovery Kit.

Принятая серверная правка: staging image pin читается из `/opt/dracoteka-staging/release.json`; production pin остаётся прежним. Compose project/service labels, PostgreSQL pin, фиксированный media volume и повторная проверка источника после чтения сохранены. Старый APP['staging'] оставлен как историческое значение, но никогда не является fallback.

Локальная версия дополнительно ограничивает размер release JSON, проверяет SHA/digest, отклоняет symlink, отсутствующий или повреждённый record. Это усиление **ещё не установлено на VPS**. В production ветке app_image() возвращает прежний pin без чтения staging-файла. Общий streaming/ZIP64 алгоритм не переписан.

Проверки: `python -m unittest discover -s deploy/stream-backup -p 'test_*.py' -v`. Все девять проверок проходят в Linux; symlink-case пропускается на Windows. Docker, SSH, credentials, реальные репозитории и Telegram тестам не нужны. В Verify workflow добавлена офлайн-проверка.

`windows/Send-StagingPullEvent.ps1` — исходник существующего staging-only уведомителя, с UTF-8 BOM для Windows PowerShell 5.1. В рабочем staging-клиенте исправлен только BOM; payload и retry не менялись. Общий/production уведомитель не изменён. Не запускать его ради проверки парсинга: это рабочий sender, использующий существующий DPAPI. Проверка кодировки выполнена отдельными безопасными probe-файлами.

Будущая установка stream.py: отдельно согласовать, сохранить текущий файл и SHA, установить атомарно с прежними owner/mode, провести staging-only capture/readback. Не менять authority, timers, production profile, runtime credentials или backup retention. Никаких forget/prune в этой задаче нет.
