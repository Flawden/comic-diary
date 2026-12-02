#!/usr/bin/env python3
"""BR01: Comic Diary disk monitor and opt-in, scoped image-retention cleanup.

Never prunes Docker volumes, containers, build cache or unrelated images.
"""
import argparse
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

MANAGED = 'comic-diary-disk-guard-v1'
REPO = 'ghcr.io/flawden/comic-diary'
COMPOSE = '/opt/comic-diary/compose.yml'
KEEPER_LIB = '/usr/local/lib/comic-diary/keeper'
CONFIG = Path('/etc/comic-diary/disk-guard.json')
STATE = Path('/var/lib/comic-diary-disk-guard')
MIN_FREE_PRUNE = 8 * 1024**3
MIN_FREE_WARN = 5 * 1024**3
MIN_FREE_CRITICAL = 2 * 1024**3
SHA_TAG = re.compile(r'[a-f0-9]{40}\Z')
DIGEST = re.compile(r'sha256:[a-f0-9]{64}\Z')


def command(*args):
    cwd = str(Path(COMPOSE).parent) if len(args) >= 2 and args[:2] == ('docker', 'compose') else None
    result = subprocess.run(args, text=True, capture_output=True, timeout=60, check=False, cwd=cwd)
    if result.returncode:
        raise RuntimeError('Command failed: ' + args[0] + ' ' + args[1])
    return result.stdout


def disk(root='/'):
    usage = shutil.disk_usage(root)
    return {'total': usage.total, 'used': usage.used, 'free': usage.free,
            'percent': round(usage.used * 100 / usage.total, 1)}


def severity(usage):
    if usage['percent'] >= 90 or usage['free'] < MIN_FREE_CRITICAL:
        return 'critical'
    if usage['percent'] >= 80 or usage['free'] < MIN_FREE_WARN:
        return 'warning'
    return 'ok'


def needs_pruning(usage):
    return usage['percent'] >= 75 or usage['free'] < MIN_FREE_PRUNE


def read_secure(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError('Missing/linked configuration')
    info = path.stat()
    if info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError('Unsafe configuration permissions')
    return json.loads(path.read_text(encoding='utf-8'))


def atomic_write(path, value):
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError('Linked state path')
    fd, temp = tempfile.mkstemp(prefix='.disk-guard-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temp, 0o600)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def notify_message(usage, level, removed=0, failed=False):
    free_gib = usage['free'] / 1024**3
    if level == 'critical':
        prefix = '🚨 КРИТИЧЕСКИ: заканчивается диск VPS'
    elif level == 'warning':
        prefix = '⚠️ Предупреждение: заполняется диск VPS'
    else:
        prefix = '☕ Диск Чайной снова в норме'
    return (f'{prefix}\nЗанято: {usage["percent"]:.1f}% · свободно: {free_gib:.1f} ГиБ.'
            + (f'\nУдалено старых ссылок на образы: {removed}.' if removed else '')
            + ('\nАвтоочистка не удалась; проверьте журнал службы.' if failed else '')
            + '\nПроверьте VPS и состояние PostgreSQL при критической тревоге.')


def should_notify(level, previous, now):
    old = previous.get('level', 'ok')
    if old != level:
        return True
    if level == 'ok':
        return False
    try:
        sent = dt.datetime.fromisoformat(previous['sentAt'])
        return now - sent >= dt.timedelta(hours=6) or now < sent
    except (KeyError, TypeError, ValueError):
        return True


def telegram_send(text):
    # Reuse existing Telegram keeper: no duplicate bot token or plaintext logs.
    sys.path.insert(0, KEEPER_LIB)
    from keeper import MANAGED as KEEPER_MANAGED, CONFIG as TG_CONFIG, read_json, send
    config = read_json(TG_CONFIG, private=True)
    if config.get('managedBy') != KEEPER_MANAGED:
        raise ValueError('Unrecognized Telegram keeper config')
    send(config, text)


def main():
    from retention_service import audit, public_result, alert_signature
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    for flag in ('dry-run', 'audit', 'check', 'run', 'manual-clean', 'test-alert', 'enable-auto-prune', 'disable-auto-prune'):
        modes.add_argument('--' + flag, action='store_true')
    parser.add_argument('--scope', choices=('all', 'production', 'staging'), default='all')
    args = parser.parse_args()
    if args.check:
        usage = disk()
        print(json.dumps({'disk': usage, 'level': severity(usage), 'thresholdExceeded': needs_pruning(usage)}))
        return 0
    config = read_secure(CONFIG)
    if config.get('managedBy') != MANAGED or type(config.get('autoPruneEnabled')) is not bool:
        raise ValueError('Invalid disk guard configuration')
    if args.test_alert:
        telegram_send('☕ Disk Guard: тест существующего канала. Очистка не выполнялась.')
        print('ALERT=TEST_SENT')
        return 0
    if args.enable_auto_prune or args.disable_auto_prune:
        if args.enable_auto_prune and config.get('destructiveApproval') != 'INFRA-RETENTION-01-APPROVED':
            raise ValueError('Separate destructive approval required')
        config['autoPruneEnabled'] = bool(args.enable_auto_prune)
        atomic_write(CONFIG, config)
        print('AUTO_PRUNE=' + ('ENABLED' if args.enable_auto_prune else 'DISABLED'))
        return 0
    scopes = None if args.scope == 'all' else (args.scope,)
    if args.dry_run or args.audit:
        result = audit(config, disk, scopes, dry_run=True)
        print(json.dumps(public_result(result), indent=2))
        return 0
    if os.geteuid() != 0 or STATE.is_symlink() or not STATE.is_dir():
        raise ValueError('Private root-owned state required')
    lock_fd = os.open(STATE / '.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('GUARD=SKIPPED; previous run active')
            return 0
        now = dt.datetime.now(dt.timezone.utc)
        try:
            result = audit(config, disk, scopes, dry_run=False, manual=args.manual_clean, clock=now)
        except Exception:
            # Keep disk alerts working even when inventory/evidence fails.
            result = {'status': 'BLOCKED', 'warnings': ['INVENTORY_UNAVAILABLE'],
                      'metrics': {'disk': disk()}, 'removedReferences': [], 'freeSpaceDeltaBytes': None}
        public = public_result(result)
        atomic_write(STATE / 'last-run.json', public)
        if '_cache' in result:
            atomic_write(STATE / 'receipts.json', result['_cache'])
            atomic_write(STATE / 'metrics.json', {'samples': result['_history']})
        if result.get('removedReferences') or any(r.get('removed') for r in result.get('artifacts', [])):
            atomic_write(STATE / 'last-cleanup.json', {key: public.get(key) for key in ('at', 'status', 'freeSpaceDeltaBytes', 'removedReferences', 'artifacts')})
        usage = result['metrics']['disk']
        warnings = alert_signature(result) if 'plan' in result else result['warnings']
        failed = result['status'] in ('BLOCKED', 'PARTIAL')
        level = severity(usage)
        if warnings and level == 'ok':
            level = 'warning'
        state_path = STATE / 'state.json'
        previous = read_secure(state_path) if state_path.exists() else {}
        fingerprint = json.dumps(warnings, sort_keys=True)
        # A changed cause gets one immediate notification; repeat is six-hourly.
        changed = previous.get('fingerprint') != fingerprint
        if should_notify(level, previous, now) or (warnings and changed):
            message = notify_message(usage, level, len(result['removedReferences']), failed)
            if warnings:
                message += '\nПричины: ' + ', '.join(warnings)
            message += '\nВнешняя копия: UNKNOWN без подтверждения отдельного хранилища.'
            telegram_send(message)
            atomic_write(state_path, {'managedBy': MANAGED, 'level': level, 'sentAt': now.isoformat(), 'fingerprint': fingerprint})
        print(json.dumps(public, indent=2))
        return int(failed)


if __name__ == '__main__':
    os.umask(0o077)
    try:
        sys.exit(main())
    except Exception:
        # Never print exceptions; keeper HTTP errors may contain bot token in URL.
        print('GUARD=FAIL; inspect Docker, configuration, and systemd journal (no secrets printed)', file=sys.stderr)
        sys.exit(1)
