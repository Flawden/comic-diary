#!/usr/bin/env python3
"""Narrow host upgrade, AUDIT ONLY. Does not deploy/restart apps or edit SSH.

Exact known preconditions, private rollback bundle, existing producer locks.
Rollback is an explicit operator action, never an automatic deployment retry.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import uuid

from retention_artifacts import unlinked
from retention_policy import UnsafeFacts
from retention_runtime import Leases, LOCKS
from retention_registry import atomic

LIB = Path('/usr/local/lib/comic-diary/disk-guard')
STATE = Path('/var/lib/comic-diary-disk-guard')
CONFIG = Path('/etc/comic-diary/disk-guard.json')
DEPLOY = Path('/usr/local/sbin/comic-diary-deploy')
KEEPER = Path('/usr/local/lib/comic-diary/keeper/keeper.py')
STAGE = Path('/opt/comic-diary-staging/bin/manager.py')
UNITS = Path('/etc/systemd/system')
OLD = {
    str(LIB / 'guard.py'): '42b84d8cf62708818c70a92ea12c23414bbd3d31c0a57eab8327cbdd3a813e22',
    str(DEPLOY): '928d541af0acd3579be6090dccb319856a6fba64f3208ae8ccea074dc1db1888',
    str(KEEPER): '03e5148ebe8d1c8ba6546aeeb775ae60fb3eb921d525e1dc4562bd16c5b7b6c2',
    str(STAGE): '6d3fc60347f93a212068648496c2c62fd679cba2403fd41a63d963295385ac52',
}
PRUNE = "docker image prune \\\n    -f \\\n    --filter 'until=168h' \\\n    >/dev/null \\\n    || true"
HOOK = '''# INFRA-RETENTION-01: no broad daemon pruning. Release the deployment
# lease only after local acceptance and DEPLOYED publication have completed.
flock -u 9
python3 /usr/local/lib/comic-diary/disk-guard/guard.py --run --scope production \\
    >/dev/null 2>&1 || echo 'RETENTION_CHECK=DEFERRED; deployment remains accepted' '''.rstrip()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def deploy_patch(text):
    if HOOK in text and PRUNE not in text:
        return text
    if text.count(PRUNE) != 1 or text.count('exec 9>"$LOCK_FILE"') != 1:
        raise UnsafeFacts('UNKNOWN_DEPLOY_SCRIPT_CONTRACT')
    return text.replace(PRUNE, HOOK)


def sources(root):
    files = {LIB / path.name: path for path in (root / 'deploy/disk-guard').glob('*.py') if not path.name.startswith('test')}
    files[KEEPER] = root / 'deploy/keeper/keeper.py'
    files[STAGE] = root / 'deploy/staging/manager.py'
    for name in ('CHECK_COMIC_DIARY_FULL_RESTORE.sh', 'CHECK_COMIC_DIARY_RESTORED_DIARY.cjs'):
        files[LIB / name] = root / 'deploy/scripts' / name
    for name in ('comic-diary-disk-guard.service', 'comic-diary-disk-guard.timer'):
        files[UNITS / name] = root / 'deploy/disk-guard' / name
    for path in files.values():
        if unlinked(path).is_file() is not True:
            raise UnsafeFacts('MISSING_SOURCE')
    return files


def preflight(root):
    files = sources(root)
    for target, source in files.items():
        unlinked(target)
        if target.exists() and str(target) not in OLD and target.suffix not in ('.service', '.timer') and sha(target) != sha(source):
            raise UnsafeFacts('UNKNOWN_EXISTING_INSTALL_TARGET')
    for target, expected in OLD.items():
        path = unlinked(Path(target))
        if not path.is_file() or path.stat().st_uid != 0:
            raise UnsafeFacts('HOST_SCRIPT_MISSING_OR_UNTRUSTED')
        if sha(path) != expected and (path not in files or sha(path) != sha(files[path])):
            # Deploy script may already contain our exact bounded hook.
            if path != DEPLOY or HOOK not in path.read_text() or PRUNE in path.read_text():
                raise UnsafeFacts('HOST_SCRIPT_DRIFT_' + path.name)
    config = json.loads(unlinked(CONFIG).read_text())
    if CONFIG.stat().st_uid != 0 or CONFIG.stat().st_mode & 0o077:
        raise UnsafeFacts('UNSAFE_CONFIG_PERMISSIONS')
    if config.get('managedBy') != 'comic-diary-disk-guard-v1':
        raise UnsafeFacts('UNMANAGED_CONFIG')
    for name in ('comic-diary-disk-guard.service', 'comic-diary-disk-guard.timer'):
        path = unlinked(UNITS / name)
        if '# Managed by comic-diary-disk-guard-v1' not in path.read_text():
            raise UnsafeFacts('UNMANAGED_UNIT')
    return files, config, deploy_patch(DEPLOY.read_text())


def run(*args):
    result = subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60, check=False)
    if result.returncode:
        raise UnsafeFacts('HOST_CONTROL_FAILED_' + args[0])


def install(root):
    files, config, patched = preflight(root)
    # Explicit installer preparation only; preview never creates lock files.
    for name in (LOCKS[-1], str(STATE / '.lock')):
        path = unlinked(name)
        descriptor = os.open(path, os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW, 0o600)
        os.close(descriptor)
    with Leases((*LOCKS, str(STATE / '.lock'))):
        files, config, patched = preflight(root)
        bundle = STATE / 'installations' / (dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + str(uuid.uuid4()))
        bundle.mkdir(parents=True, mode=0o700)
        os.chmod(bundle.parent, 0o700)
        targets = {**files, DEPLOY: None, CONFIG: None}
        manifest = []
        for index, target in enumerate(targets):
            unlinked(target)
            existed = target.exists()
            record = {'target': str(target), 'existed': existed, 'backup': str(index), 'oldSha256': sha(target) if existed else None}
            if existed:
                shutil.copy2(target, bundle / str(index))
                os.chmod(bundle / str(index), 0o600)
                record['mode'] = target.stat().st_mode & 0o777
            manifest.append(record)
        atomic(bundle / 'manifest.json', {'state': 'PREPARED', 'files': manifest})
        run('systemctl', 'stop', 'comic-diary-disk-guard.timer')
        try:
            # Disable before replacing any module, including a partial install.
            config.update(autoPruneEnabled=False, destructiveApproval=None, retentionVersion=2)
            config.setdefault('pins', [])
            atomic(CONFIG, config)
            for name in ('operations', 'scratch', 'docker-client'):
                path = unlinked(STATE / name)
                path.mkdir(exist_ok=True, mode=0o700)
                os.chmod(path, 0o700)
            for target, source in files.items():
                data = source.read_bytes()
                # Sources arrive from a Linux git archive: never normalize code
                # here, because stage receipts pin the exact repository bytes.
                target.write_bytes(data)
                os.chmod(target, 0o644 if target.suffix in ('.service', '.timer') else 0o600)
            DEPLOY.write_text(patched)
            for record in manifest:
                record['installedSha256'] = sha(Path(record['target']))
            atomic(bundle / 'manifest.json', {'state': 'INSTALLED_AUDIT_ONLY', 'files': manifest})
            run('systemd-analyze', 'verify', '/etc/systemd/system/comic-diary-disk-guard.service',
                '/etc/systemd/system/comic-diary-disk-guard.timer')
            run('systemctl', 'daemon-reload')
        finally:
            # No application deployment/restart and no automatic host rollback.
            run('systemctl', 'start', 'comic-diary-disk-guard.timer')
    return bundle


def rollback(bundle):
    bundle = unlinked(bundle)
    if bundle.parent != STATE / 'installations':
        raise UnsafeFacts('INVALID_ROLLBACK_ROOT')
    value = json.loads((bundle / 'manifest.json').read_text())
    if value.get('state') != 'INSTALLED_AUDIT_ONLY':
        raise UnsafeFacts('INSTALLATION_NOT_COMPLETED_REVIEW_REQUIRED')
    with Leases((*LOCKS, str(STATE / '.lock'))):
        for record in value['files']:
            target = unlinked(record['target'])
            if sha(target) != record['installedSha256']:
                raise UnsafeFacts('ROLLBACK_REFUSES_SUBSEQUENT_CHANGES')
            if record['existed'] and sha(bundle / record['backup']) != record['oldSha256']:
                raise UnsafeFacts('ROLLBACK_BUNDLE_CHANGED')
        run('systemctl', 'stop', 'comic-diary-disk-guard.timer')
        for record in value['files']:
            target = Path(record['target'])
            if record['existed']:
                shutil.copyfile(bundle / record['backup'], target)
                os.chmod(target, record['mode'])
            else:
                target.unlink()
        # Old pruning must remain off until separately reviewed, even if the
        # saved v1 config had opted into its weaker policy.
        config = json.loads(CONFIG.read_text())
        config['autoPruneEnabled'] = False
        atomic(CONFIG, config)
        run('systemctl', 'daemon-reload')
        run('systemctl', 'start', 'comic-diary-disk-guard.timer')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--plan', action='store_true')
    mode.add_argument('--install-audit', action='store_true')
    mode.add_argument('--rollback', type=Path)
    parser.add_argument('--source-root', type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise UnsafeFacts('ROOT_REQUIRED')
    if args.rollback:
        rollback(args.rollback)
        print('RETENTION_INSTALL=ROLLED_BACK; AUTO_PRUNE=OFF')
    elif args.install_audit:
        print('RETENTION_INSTALL=AUDIT_ONLY; ROLLBACK_BUNDLE=' + str(install(args.source_root)))
    else:
        files, _, _ = preflight(args.source_root)
        print(json.dumps({'mode': 'AUDIT_ONLY', 'files': list(map(str, files)),
                          'deploymentScriptPatch': 'REMOVE_BROAD_PRUNE_ADD_SCOPED_HOOK',
                          'destructiveApproval': False}, indent=2))


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        print('RETENTION_INSTALL=FAIL; ' + (str(error) if isinstance(error, UnsafeFacts) else type(error).__name__))
        raise SystemExit(1)
