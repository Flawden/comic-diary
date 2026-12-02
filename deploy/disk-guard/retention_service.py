"""Disk Guard v2 orchestration. Read-only previews never create state/locks."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess

from retention_inventory import collect, PublicGitHub
from retention_policy import plan, REPOSITORIES, UnsafeFacts
from retention_runtime import execute, Leases, LOCKS
from retention_registry import inventory as operations
from retention_artifacts import clean_media_copies, SCRATCH

STATE = Path('/var/lib/comic-diary-disk-guard')
COMPOSE = {'production': '/opt/comic-diary/compose.yml', 'staging': '/opt/comic-diary-staging/compose.yml'}
SCHEMA_QUERY = r"""
const {Client}=require('pg'),crypto=require('node:crypto');
(async()=>{const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
try {await db.query('BEGIN READ ONLY');
const rows=(await db.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
if(!rows.length||rows.some(r=>!/^[a-f0-9]{64}$/.test(r.hash)))throw Error('schema');
console.log(crypto.createHash('sha256').update(JSON.stringify(rows.map(r=>r.hash))).digest('hex'));
await db.query('ROLLBACK');}finally{await db.end();}})().catch(()=>process.exit(1));
"""


def schema(scope):
    environment = {k: v for k, v in os.environ.items() if not k.startswith('DOCKER_')}
    result = subprocess.run(['docker', '--host', 'unix:///var/run/docker.sock', '--config',
        str(STATE / 'docker-client'), 'compose', '--project-name',
        {'production': 'comic-diary', 'staging': 'comic-diary-stage'}[scope],
        '-f', COMPOSE[scope], 'exec', '-T', 'app', 'node', '-e', SCHEMA_QUERY],
        cwd=str(Path(COMPOSE[scope]).parent), env=environment, capture_output=True, text=True, timeout=30, check=False)
    value = result.stdout.strip()
    if result.returncode or len(value) != 64 or any(c not in 'abcdef0123456789' for c in value):
        raise UnsafeFacts('LIVE_SCHEMA_UNCONFIRMED')
    return value


def directory_bytes(root):
    """Regular files only; no symlink traversal, no Docker storage traversal."""
    if not root.exists():
        return 0
    if root.is_symlink():
        raise UnsafeFacts('LINKED_METRICS_ROOT')
    total = 0
    for folder, directories, files in os.walk(root, followlinks=False):
        base = Path(folder)
        directories[:] = [name for name in directories if not (base / name).is_symlink()]
        for name in files:
            path = base / name
            if not path.is_symlink() and path.is_file():
                total += path.stat().st_size
    return total


def deltas(history, now, free):
    result = {}
    for name, duration in (('24h', dt.timedelta(days=1)), ('7d', dt.timedelta(days=7))):
        target = now - duration
        older = [sample for sample in history if dt.datetime.fromisoformat(sample['at']) <= target]
        latest = max(older, key=lambda x: x['at']) if older else None
        # Do not present an arbitrary ancient observation as exactly 24h/7d.
        if latest and target - dt.datetime.fromisoformat(latest['at']) <= dt.timedelta(hours=1):
            result[name] = free - latest['free']
        else:
            result[name] = None
    return result


def audit(config, usage, scopes=None, dry_run=True, manual=False, clock=None):
    now = clock or dt.datetime.now(dt.timezone.utc)
    warnings = []
    # Cache reads only. A failed public refresh blocks deletion, even with cache.
    cache_path = STATE / 'receipts.json'
    from guard import read_secure
    cached = read_secure(cache_path) if cache_path.exists() else {}
    try:
        evidence = PublicGitHub().history(cached)
    except Exception:
        evidence = {'receipts': {}, 'cache': cached, 'legacyUnconfirmed': []}
        warnings.append('SUCCESS_HISTORY_REFRESH_UNAVAILABLE')
    def refresh():
        facts = collect()
        # Schema can change between the preflight and lock acquisition. Query
        # under producer locks, on every decision including immediately before rmi.
        schemas = {}
        for scope in (scopes or REPOSITORIES):
            try:
                schemas[scope] = schema(scope)
            except Exception:
                code = scope.upper() + '_LIVE_SCHEMA_UNCONFIRMED'
                if code not in warnings:
                    warnings.append(code)
        # Re-read config before every rmi so a newly added pin wins immediately.
        from guard import CONFIG
        fresh_config = read_secure(CONFIG) if CONFIG.exists() else config
        if not dry_run and enabled and (fresh_config.get('destructiveApproval') != 'INFRA-RETENTION-01-APPROVED' or
                (not manual and fresh_config.get('autoPruneEnabled') is not True)):
            raise UnsafeFacts('CLEANUP_DISABLED_DURING_OPERATION')
        return plan(facts['images'], facts['containers'], facts['current'], schemas,
                    evidence['receipts'], fresh_config.get('pins', []), now, scopes)

    from guard import needs_pruning
    enabled = config.get('destructiveApproval') == 'INFRA-RETENTION-01-APPROVED' and (
        manual or config.get('autoPruneEnabled') is True)
    execution = execute(refresh, usage, needs_pruning, destructive_enabled=enabled,
                        manual=manual, dry_run=dry_run)
    if 'plan' not in execution:
        # Missing/busy locks still permit an explicitly non-atomic report; the
        # executor has already refused any mutation. Never use this for rmi.
        execution['previewNotAtomic'] = True
        execution['plan'] = refresh()
    execution['at'] = now.isoformat()
    execution['warnings'] = warnings
    execution['legacyUnconfirmed'] = evidence['legacyUnconfirmed']
    records = operations(now)
    execution['artifacts'] = []
    # Artifact cleanup gets the same complete lock set, and the same approval.
    # All previews are pure even if legacy autoPruneEnabled was true.
    try:
        with Leases():
            sources = [source for c in collect()['containers'] for source in c['mountSources']]
            for record in records:
                if record.get('purpose') != 'full-restore':
                    execution['artifacts'].append({'id': record['id'], 'action': 'KEEP', 'reason': 'REGISTERED_REPORT_ONLY_RESOURCE'})
                    continue
                if scopes is not None and 'production' not in scopes:
                    execution['artifacts'].append({'id': record['id'], 'action': 'KEEP', 'reason': 'OUTSIDE_SELECTED_SCOPE'})
                    continue
                execution['artifacts'].append(clean_media_copies(record, now, sources,
                    dry_run=dry_run or not enabled))
    except Exception as error:
        execution['artifactsBlocked'] = str(error) if isinstance(error, UnsafeFacts) else type(error).__name__
    if any(item['action'] == 'PARTIAL' for item in execution['artifacts']):
        execution['status'] = 'PARTIAL'
    p = execution['plan']
    current_usage = usage()
    execution['after'] = current_usage
    execution['freeSpaceDeltaBytes'] = current_usage['free'] - execution['before']['free']
    history_path = STATE / 'metrics.json'
    history = read_secure(history_path).get('samples', []) if history_path.exists() else []
    cleanup_path = STATE / 'last-cleanup.json'
    last_cleanup = read_secure(cleanup_path) if cleanup_path.exists() else None
    execution['metrics'] = {
        'disk': current_usage, 'freeSpaceDelta': deltas(history, now, current_usage['free']),
        'productionImages': p['environments'].get('production', {}).get('ownedUniqueImages'),
        'stagingImages': p['environments'].get('staging', {}).get('ownedUniqueImages'),
        'protectedImages': p['protectedUniqueImages'], 'candidateImages': p['candidateUniqueImages'],
        'temporaryBytes': directory_bytes(SCRATCH),
        'backupBytes': directory_bytes(Path('/opt/comic-diary/backups')),
        'offHostBackup': {'status': 'UNKNOWN', 'reason': 'NO_CONFIRMED_EXTERNAL_COPY_RECEIPT'},
        'expiredOperations': sum(r['expired'] and r['state'] != 'RUNNING' and (any(
            (SCRATCH / r['id'] / name).exists() for name in ('captured-media', 'restored-media')) or
            (r.get('purpose') != 'full-restore' and bool(r.get('resources')))) for r in records),
        'lastCleanup': ({key: last_cleanup.get(key) for key in ('at', 'status', 'freeSpaceDeltaBytes')}
                        if last_cleanup else None),
    }
    execution['_cache'] = evidence['cache']
    execution['_history'] = [s for s in history if dt.datetime.fromisoformat(s['at']) >= now - dt.timedelta(days=8)] + [
        {'at': now.isoformat(), 'free': current_usage['free']}]
    return execution


def public_result(result):
    return {key: value for key, value in result.items() if not key.startswith('_')}


def alert_signature(result):
    warnings = list(result['warnings'])
    warnings += [scope + ':' + warning for scope, facts in result['plan']['environments'].items() for warning in facts['warnings']]
    for scope, facts in result['plan']['environments'].items():
        if facts['ownedUniqueImages'] > facts['requiredPrevious'] + 1:
            warnings.append(scope.upper() + '_EXCESS_IMAGE_COUNT_REVIEW_PINS_AND_CANDIDATES')
    if result['status'] in ('BLOCKED', 'PARTIAL'):
        warnings.append('CLEANUP_' + result['status'])
    if result['metrics']['expiredOperations']:
        warnings.append('EXPIRED_OPERATIONS')
    if result['metrics']['offHostBackup']['status'] == 'UNKNOWN':
        warnings.append('OFFHOST_BACKUP_UNCONFIRMED')
    change = result['metrics']['freeSpaceDelta']['24h']
    if change is not None and change < -2 * 1024**3:
        warnings.append('RAPID_GROWTH_24H')
    return sorted(set(warnings))
