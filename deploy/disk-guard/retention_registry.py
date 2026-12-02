"""Root-private operation registry. Unknown historical resources stay report-only.

Producers must hold the shared artifacts flock for their whole operation. The
registry does not delete containers, networks, volumes, checkouts or exports.
Only independently verified expanded restore copies have an executable cleaner.
"""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import tempfile
import uuid

from retention_artifacts import SCRATCH, UUID, unlinked, file_hash, CORE
from retention_policy import MANAGED, UnsafeFacts, timestamp

ROOT = Path('/var/lib/comic-diary-disk-guard/operations')
PURPOSES = ('full-restore', 'checkout', 'image-export', 'load-test', 'infrastructure-install')


def atomic(path, value):
    unlinked(path)
    fd, temporary = tempfile.mkstemp(prefix='.operation-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            json.dump(value, stream, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def private_directory(path):
    unlinked(path)
    info = path.stat()
    if not path.is_dir() or info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise UnsafeFacts('UNSAFE_REGISTRY_DIRECTORY')


def process_identity(pid, proc=Path('/proc')):
    boot = (proc / 'sys/kernel/random/boot_id').read_text().strip()
    # comm can contain spaces/parentheses: starttime is field 22 after final ).
    data = (proc / str(pid) / 'stat').read_text()
    return {'pid': pid, 'bootId': boot, 'startTicks': data.rsplit(')', 1)[1].split()[19]}


def alive(owner, proc=Path('/proc')):
    try:
        return process_identity(owner['pid'], proc) == owner
    except FileNotFoundError:
        return False
    except (OSError, KeyError, ValueError, IndexError):
        raise UnsafeFacts('OPERATION_OWNER_UNCONFIRMED') from None


def begin(pid, now, root=ROOT, scratch=SCRATCH, purpose='full-restore'):
    if purpose not in PURPOSES:
        raise UnsafeFacts('UNKNOWN_OPERATION_PURPOSE')
    private_directory(root)
    private_directory(scratch)
    identity = str(uuid.uuid4())
    folder = scratch / identity
    folder.mkdir(mode=0o700)
    atomic(folder / '.managed.json', {'managedBy': MANAGED, 'id': identity})
    record = {'managedBy': MANAGED, 'id': identity, 'purpose': purpose,
              'owner': process_identity(pid), 'createdAt': now.isoformat(),
              'expiresAt': (now + dt.timedelta(days=7)).isoformat(), 'state': 'RUNNING',
              'keep': False, 'cleanupMethod': ('verified-expanded-media-only' if purpose == 'full-restore' else 'producer-owned cleanup; otherwise report-only'),
              'scratch': str(folder), 'resources': []}
    atomic(root / (identity + '.json'), record)
    return record


def read_record(identity, root=ROOT):
    if not UUID.fullmatch(identity):
        raise UnsafeFacts('INVALID_OPERATION_ID')
    private_directory(root)
    path = unlinked(root / (identity + '.json'))
    info = path.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o077 or info.st_nlink != 1:
        raise UnsafeFacts('UNSAFE_OPERATION_RECORD')
    value = json.loads(path.read_text(encoding='utf-8'))
    if value.get('id') != identity or value.get('managedBy') != MANAGED:
        raise UnsafeFacts('UNKNOWN_OPERATION_RECORD')
    return value


def finish(identity, succeeded, now, bundle=None, root=ROOT):
    record = read_record(identity, root)
    if record['state'] != 'RUNNING':
        raise UnsafeFacts('OPERATION_ALREADY_FINISHED')
    record.update(state='SUCCEEDED' if succeeded else 'FAILED', finishedAt=now.isoformat(),
                  expiresAt=now.isoformat() if succeeded else (now + dt.timedelta(days=7)).isoformat())
    if succeeded and record['purpose'] == 'full-restore':
        if bundle is None:
            raise UnsafeFacts('PRESERVED_BUNDLE_REQUIRED')
        bundle = unlinked(bundle)
        record['bundle'] = {'root': str(bundle), 'hashes': {name: file_hash(bundle / name) for name in CORE}}
        # Validate independence before publishing a successful state.
        from retention_artifacts import verify_bundle
        verify_bundle(record)
    elif succeeded:
        # A registered checkout/export is not automatically a safe delete root.
        record['expiresAt'] = (now + dt.timedelta(days=1)).isoformat()
    atomic(root / (identity + '.json'), record)
    return record


def inventory(now, root=ROOT, is_alive=alive):
    if not root.exists():
        return []
    private_directory(root)
    records = []
    for path in sorted(root.glob('*.json')):
        record = read_record(path.stem, root)
        if record['state'] == 'RUNNING' and not is_alive(record.get('owner', {})):
            # Observation only: interrupted state is recoverable without a write.
            record = {**record, 'state': 'INTERRUPTED', 'observedInterrupted': True}
        record['expired'] = timestamp(record['expiresAt']) <= now
        records.append(record)
    return records


def resource(identity, kind, value, root=ROOT):
    import re
    if kind not in ('container', 'network', 'volume', 'checkout', 'export', 'load-test') or not re.fullmatch(r'[A-Za-z0-9_./:-]{1,512}', value):
        raise UnsafeFacts('INVALID_OPERATION_RESOURCE')
    record = read_record(identity, root)
    if record['state'] != 'RUNNING':
        raise UnsafeFacts('OPERATION_ALREADY_FINISHED')
    record['resources'].append({'kind': kind, 'id': value, 'cleanup': 'producer-owned-only; otherwise report for review'})
    atomic(root / (identity + '.json'), record)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    start = sub.add_parser('begin')
    start.add_argument('--owner-pid', type=int, required=True)
    start.add_argument('--purpose', choices=PURPOSES, default='full-restore')
    end = sub.add_parser('finish')
    end.add_argument('--id', required=True)
    end.add_argument('--status', choices=['SUCCEEDED', 'FAILED'], required=True)
    end.add_argument('--bundle', type=Path)
    allocated = sub.add_parser('resource')
    allocated.add_argument('--id', required=True)
    allocated.add_argument('--kind', required=True)
    allocated.add_argument('--resource', required=True)
    pinned = sub.add_parser('pin')
    pinned.add_argument('--id', required=True)
    pinned.add_argument('--keep', choices=('true', 'false'), required=True)
    sub.add_parser('list')
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise UnsafeFacts('ROOT_REQUIRED')
    now = dt.datetime.now(dt.timezone.utc)
    if args.command == 'begin':
        print(begin(args.owner_pid, now, purpose=args.purpose)['id'])
    elif args.command == 'finish':
        finish(args.id, args.status == 'SUCCEEDED', now, args.bundle)
    elif args.command == 'resource':
        resource(args.id, args.kind, args.resource)
    elif args.command == 'pin':
        from retention_runtime import Leases, LOCKS
        with Leases((LOCKS[-1],)):
            record = read_record(args.id)
            record['keep'] = args.keep == 'true'
            atomic(ROOT / (args.id + '.json'), record)
    else:
        print(json.dumps(inventory(now), indent=2))


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main()
    except Exception:
        raise SystemExit('OPERATION_REGISTRY=FAIL; no secret diagnostics printed')
