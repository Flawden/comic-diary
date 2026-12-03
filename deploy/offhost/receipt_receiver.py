#!/usr/bin/env python3
"""Root-local, bounded receipt receiver. No port or SSH configuration changes.

Transport activation requires separate owner review. Existing read-only SSH
export continues to accept ONLY list/get until that review and installation.
"""
import argparse
import contextlib
import datetime as dt
import json
import os
from pathlib import Path
import re
import stat
import sys

from offsite_model import Refused, atomic_json, canonical, digest_bytes, production_manifest, small_json
from offsite_receipts import accept, challenge, stamp, status, verify_signature

ROOT = Path('/var/lib/comic-diary-keeper/offsite')
POLICY = Path('/etc/comic-diary/offsite-public.json')
SIGNERS = Path('/etc/comic-diary/offsite-allowed-signers')


def private_root_file(path, root=True):
    path = Path(path)
    for parent in (path, *path.parents):
        if parent.is_symlink():
            raise Refused('LINKED_RECEIPT_FILE')
    info = path.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o077 or (root and info.st_uid != 0):
        raise Refused('UNSAFE_RECEIPT_PERMISSIONS')


def expected_from_server(backup_id):
    sys.path.insert(0, '/usr/local/lib/comic-diary-backup-pull')
    from exporter import describe, small_json as export_json, ROOT as BACKUPS
    latest = export_json(BACKUPS / 'last-success.json')
    if latest.get('backup') != backup_id:
        raise Refused('RECEIPT_MUST_MATCH_CURRENT_SERVER_BACKUP')
    return digest_bytes(canonical(production_manifest(describe(BACKUPS, backup_id))))


class Receiver:
    def __init__(self, root, storage_ids, expected, verifier):
        self.root = Path(root)
        self.storage_ids = storage_ids
        self.expected = expected
        self.verifier = verifier

    def ledger(self):
        p = self.root / 'ledger.json'
        if not p.exists():
            return {'schemaVersion': 1, 'channels': {}}
        value = small_json(p, 65536)
        if value.get('schemaVersion') != 1 or set(value.get('channels', {})) - {'pc', 'cloud'}:
            raise Refused('UNRECOGNIZED_RECEIPT_LEDGER')
        return value

    def issue(self, backup_id, location, storage, clock):
        if self.storage_ids.get(location) != storage:
            raise Refused('UNAPPROVED_RECEIPT_STORAGE')
        expected = self.expected(backup_id)
        ledger = self.ledger()
        channel = ledger['channels'].setdefault(location, {})
        pending = channel.get('pending')
        if pending and all(pending.get(k) == v for k, v in (
                ('backupId', backup_id), ('manifestSha256', expected), ('location', location), ('storageId', storage))):
            if stamp(pending['issuedAt']) <= clock <= stamp(pending['expiresAt']):
                return pending
        pending = challenge(backup_id, expected, location, storage, clock)
        channel['pending'] = pending
        atomic_json(self.root / 'ledger.json', ledger)
        return pending

    def receive(self, envelope, clock):
        # Verify signature BEFORE reading caller-supplied identity fields.
        value = self.verifier(envelope)
        location = value['location']
        if self.storage_ids.get(location) != value['storageId']:
            raise Refused('UNAPPROVED_RECEIPT_STORAGE')
        expected = self.expected(value['backupId'])
        ledger = self.ledger()
        channel = ledger['channels'].setdefault(location, {})
        record = accept(envelope, expected, channel.get('pending'), channel.get('accepted'),
                        clock, lambda _: value)
        replay = record == channel.get('accepted')
        channel['accepted'] = record
        if not replay:
            channel['pending'] = None
            # Atomic single-ledger update consumes the nonce with acceptance.
            atomic_json(self.root / 'ledger.json', ledger)
        # A replay acknowledges the original record but must not consume a new
        # challenge which may have been issued since that record was accepted.
        return {'result': 'ACCEPTED', 'backupId': value['backupId'], 'location': location,
                'verifiedAt': record['payload']['verifiedAt'], 'acceptedAt': record['acceptedAt']}

    def copies(self, backup_id, clock):
        expected = self.expected(backup_id)
        ledger = self.ledger()
        result = {}
        for location in ('pc', 'cloud'):
            record = ledger['channels'].get(location, {}).get('accepted')

            def reverify(saved):
                value = self.verifier(saved['envelope'])
                if canonical(value) != canonical(saved['payload']):
                    raise Refused('LEDGER_SIGNATURE_PAYLOAD_MISMATCH')
                if value['location'] != location or value['storageId'] != self.storage_ids[location]:
                    raise Refused('LEDGER_CHANNEL_MISMATCH')

            result[location] = status(record, backup_id, expected, clock, reverify)
        return result


@contextlib.contextmanager
def server_receiver():
    """Fixed private paths only. Does not install keys/config or create a listener."""
    import fcntl
    if os.geteuid() != 0:
        raise Refused('RECEIPT_ROOT_REQUIRED')
    private_root_file(POLICY)
    private_root_file(SIGNERS)
    policy = small_json(POLICY, 4096)
    if policy.get('enabled') is not True or policy.get('managedBy') != 'comic-diary-offsite-v1':
        raise Refused('RECEIPTS_NOT_ACTIVATED')
    ids = policy.get('storageIds', {})
    if set(ids) != {'pc', 'cloud'} or not re.fullmatch(r'pc-[a-f0-9]{16}', ids['pc']) or not re.fullmatch(r'gdrive-[a-f0-9]{16}', ids['cloud']):
        raise Refused('INVALID_PUBLIC_RECEIPT_POLICY')
    for p in (ROOT, *ROOT.parents):
        if p.is_symlink():
            raise Refused('LINKED_RECEIPT_STATE')
    info = ROOT.stat()
    if not ROOT.is_dir() or info.st_uid != 0 or info.st_mode & 0o077:
        raise Refused('UNSAFE_RECEIPT_ROOT')
    lock_path = ROOT / '.lock'
    private_root_file(lock_path)
    descriptor = os.open(lock_path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(descriptor, 'rb') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ledger = ROOT / 'ledger.json'
        if ledger.exists():
            private_root_file(ledger)
        yield Receiver(ROOT, ids, expected_from_server,
                       lambda e: verify_signature(e, SIGNERS))


def read_signed(stream):
    raw = stream.read(16385)
    if not raw or len(raw) > 16384:
        raise Refused('RECEIPT_INPUT_TOO_LARGE')

    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise Refused('DUPLICATE_RECEIPT_JSON_KEY')
            value[key] = item
        return value

    try:
        return json.loads(raw, object_pairs_hook=unique)
    except (ValueError, UnicodeError):
        raise Refused('INVALID_RECEIPT_JSON') from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('challenge', 'accept', 'status'))
    parser.add_argument('--backup')
    parser.add_argument('--location', choices=('pc', 'cloud'))
    parser.add_argument('--storage')
    args = parser.parse_args()
    clock = dt.datetime.now(dt.timezone.utc)
    with server_receiver() as receiver:
        if args.action == 'challenge':
            result = receiver.issue(args.backup, args.location, args.storage, clock)
        elif args.action == 'accept':
            import signal
            def expired(*_):
                raise TimeoutError('RECEIPT_STDIN_TIMEOUT')
            signal.signal(signal.SIGALRM, expired)
            signal.alarm(10)
            try:
                result = receiver.receive(read_signed(sys.stdin.buffer), clock)
            finally:
                signal.alarm(0)
        else:
            result = receiver.copies(args.backup, clock)
        print(json.dumps(result))


if __name__ == '__main__':
    try:
        main()
    except Refused as error:
        # Fixed enums only, never reflected input/provider exception strings.
        fresh = {'CHALLENGE_MISSING_USED_OR_WRONG', 'CHALLENGE_OR_VERIFICATION_EXPIRED',
                 'STALE_VERIFICATION', 'OUT_OF_ORDER_RECEIPT'}
        if error.args and error.args[0] in fresh:
            print(json.dumps({'result': 'REJECTED', 'reason': 'FRESH_VERIFICATION_REQUIRED'}))
        else:
            print(json.dumps({'result': 'FAILED', 'reason': 'RECEIPT_CHECK_OR_ACCESS_FAILED'}))
        sys.exit(1)
    except Exception:
        print(json.dumps({'result': 'FAILED', 'reason': 'RECEIPT_CHECK_OR_ACCESS_FAILED'}))
        sys.exit(1)
