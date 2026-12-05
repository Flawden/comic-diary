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

from offsite_model import Refused, atomic_json, canonical, digest_bytes, production_manifest, small_json, BACKUP, HEX
from offsite_receipts import accept, challenge, stamp, status, verify_signature, validate_payload, receipt_time

ROOT = Path('/var/lib/comic-diary-keeper/offsite')
POLICY = Path('/etc/comic-diary/offsite-public.json')
SIGNERS = Path('/etc/comic-diary/offsite-allowed-signers')


def private_root_file(path, root=True):
    path = Path(path)
    for parent in (path, *path.parents):
        if parent.is_symlink():
            raise Refused('LINKED_RECEIPT_FILE')
    for parent in path.parents:
        info = parent.stat()
        if root and (info.st_uid != 0 or info.st_mode & 0o022):
            raise Refused('UNSAFE_RECEIPT_PARENT')
    info = path.stat()
    if info.st_size > 65536:
        raise Refused('RECEIPT_FILE_TOO_LARGE')
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o077 or (root and info.st_uid != 0):
        raise Refused('UNSAFE_RECEIPT_PERMISSIONS')


def expected_from_server(backup_id, clock=None, require_fresh=True, require_latest=True):
    sys.path.insert(0, '/usr/local/lib/comic-diary-backup-pull')
    from exporter import describe, small_json as export_json, ROOT as BACKUPS
    latest = export_json(BACKUPS / 'last-success.json')
    if require_latest and latest.get('backup') != backup_id:
        raise Refused('RECEIPT_MUST_MATCH_CURRENT_SERVER_BACKUP')
    description = describe(BACKUPS, backup_id)
    age = (clock or dt.datetime.now(dt.timezone.utc)) - stamp(description['completedAt'])
    if require_fresh and not -dt.timedelta(minutes=5) <= age <= dt.timedelta(hours=36):
        raise Refused('SERVER_BACKUP_NOT_FRESH')
    return digest_bytes(canonical(production_manifest(description)))


def atomic_state(path, value):
    """One fixed bounded scratch per slot, serialized by the receiver lock.

    Disconnect/kill/reboot cannot accumulate random temporary files. Only these
    registered scratch files may be recovered; unknown resources are untouched.
    """
    path = Path(path)
    if path.name not in {'ledger.json', 'rate.json', 'audit.json', 'history.json'}:
        raise Refused('UNKNOWN_STATE_SLOT')
    raw = canonical(value)
    if len(raw) > 32768 or path.parent.is_symlink():
        raise Refused('RECEIPT_STATE_LIMIT')
    temporary = path.with_name('.'+path.name+'.pending')
    for candidate in (path, temporary):
        if candidate.exists() or candidate.is_symlink():
            info = candidate.lstat()
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                    or info.st_mode & 0o077 or info.st_size > 32768
                    or (hasattr(os, 'geteuid') and info.st_uid != os.geteuid())):
                raise Refused('UNSAFE_STATE_SLOT')
    if temporary.exists():
        temporary.unlink()  # fixed, checked own scratch only; NEVER a backup
    descriptor = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY |
                         getattr(os, 'O_NOFOLLOW', 0), 0o600)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        os.replace(temporary, path)
        if os.name != 'nt':
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try: os.fsync(directory)
            finally: os.close(directory)
    finally:
        if temporary.exists(): temporary.unlink()


def validate_ledger_value(value, storage_ids):
    if (set(value) != {'schemaVersion', 'channels'} or type(value.get('schemaVersion')) is not int
            or value['schemaVersion'] != 1 or not isinstance(value['channels'], dict)
            or set(value['channels']) - {'pc', 'cloud'}):
        raise Refused('UNRECOGNIZED_RECEIPT_LEDGER')
    for location, channel in value['channels'].items():
        if not isinstance(channel, dict) or set(channel) - {'pending', 'accepted', 'lastChallengeAt'}:
            raise Refused('UNRECOGNIZED_RECEIPT_LEDGER')
        if channel.get('lastChallengeAt') is not None: stamp(channel['lastChallengeAt'])
        pending = channel.get('pending')
        if pending is not None:
            fields = {'backupId','manifestSha256','location','storageId','nonce','issuedAt','expiresAt'}
            if (not isinstance(pending, dict) or set(pending) != fields
                    or not isinstance(pending['backupId'], str) or not BACKUP.fullmatch(pending['backupId'])
                    or not isinstance(pending['manifestSha256'], str) or not HEX.fullmatch(pending['manifestSha256'])
                    or pending['location'] != location or pending['storageId'] != storage_ids[location]
                    or not re.fullmatch(r'[a-f0-9]{32}', pending['nonce'])
                    or stamp(pending['expiresAt']) - stamp(pending['issuedAt']) != dt.timedelta(hours=2)):
                raise Refused('UNRECOGNIZED_RECEIPT_LEDGER')
        record = channel.get('accepted')
        if record is not None:
            if not isinstance(record, dict) or record.get('schemaVersion') != 1:
                raise Refused('UNRECOGNIZED_RECEIPT_LEDGER')
            if (digest_bytes(canonical(record['envelope'])) != record['envelopeSha256']
                    or canonical(record['payload']) != canonical(record['envelope']['payload'])):
                raise Refused('CORRUPT_RECEIPT_LEDGER')
            validate_payload(record['payload'])
            if record['payload']['location'] != location or record['payload']['storageId'] != storage_ids[location]:
                raise Refused('CORRUPT_RECEIPT_LEDGER')
            stamp(record['acceptedAt'])
    return value


class Receiver:
    def __init__(self, root, storage_ids, expected, verifier, writer=atomic_json, status_expected=None):
        self.root = Path(root)
        self.storage_ids = storage_ids
        self.expected = expected
        self.status_expected = status_expected or expected
        self.verifier = verifier
        self.writer = writer

    def ledger(self):
        p = self.root / 'ledger.json'
        if not p.exists():
            return {'schemaVersion': 1, 'channels': {}}
        value = small_json(p, 65536)
        return validate_ledger_value(value,self.storage_ids)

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
        previous_issue = channel.get('lastChallengeAt')
        if previous_issue and clock - stamp(previous_issue) < dt.timedelta(seconds=60):
            raise Refused('RECEIPT_CHALLENGE_COOLDOWN')
        pending = challenge(backup_id, expected, location, storage, clock)
        channel['lastChallengeAt'] = clock.isoformat()
        channel['pending'] = pending
        self.writer(self.root / 'ledger.json', ledger)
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
            self.writer(self.root / 'ledger.json', ledger)
        # A replay acknowledges the original record but must not consume a new
        # challenge which may have been issued since that record was accepted.
        return {'result': 'ACCEPTED', 'backupId': value['backupId'], 'location': location,
                ('verifiedAt' if value['result']=='VERIFIED' else 'failedAt'): receipt_time(record['payload']), 'acceptedAt': record['acceptedAt']}

    def copies(self, backup_id, clock):
        expected = self.status_expected(backup_id)
        try:
            ledger = self.ledger()
        except Exception:
            return {k: {'status':'FAILED','reason':'INVALID_COPY_RECEIPT'} for k in ('pc','cloud')}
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

    def rotation(self):
        # Prepared source only. Installation and policy activation are separate.
        library=Path('/usr/local/lib/comic-diary')
        for path in (library/'backup.py', library/'backup_rotation.py'):
            private_root_file(path)
        sys.path.insert(0,str(library))
        import backup_rotation
        import backup
        from exporter import inventory, ROOT as BACKUPS

        def rows():
            value=inventory(BACKUPS)
            if value.get('skippedCount',0): raise Refused('UNVERIFIED_SERVER_INVENTORY')
            return ([{'id':r['name'],'completedAt':r['completedAt'],
                      'manifestSha256':digest_bytes(canonical(production_manifest(r))),
                      'manifest':production_manifest(r)} for r in value['backups']],value['latest'])

        def proofs(identifier,sha,now):
            result=self.historical(identifier).copies(identifier,now)
            if any(r.get('manifestSha256')!=sha for r in result.values()):
                raise Refused('HISTORICAL_MANIFEST_MISMATCH')
            return result

        return backup_rotation.Rotation(BACKUPS,rows,proofs,backup.verify,backup.write_json)

    def historical(self, backup_id):
        candidate=self.rotation().candidate()
        if candidate.get('result')=='OFF': raise Refused('ROTATION_NOT_ACTIVATED')
        row=candidate.get('candidate')
        if not row or row['id']!=backup_id: raise Refused('NOT_CURRENT_ROTATION_CANDIDATE')
        return HistoricalReceiver(self,backup_id)


class HistoricalReceiver(Receiver):
    """Reuses exact V1 signature/nonce rules, isolated bounded per-backup slots.

    Latest-only ledger semantics remain unchanged. No native/restic V2 receipts.
    """
    def __init__(self,parent,backup_id):
        self.parent=parent;self.backup_id=backup_id
        def expected(identifier):
            if identifier!=backup_id: raise Refused('HISTORICAL_BINDING_MISMATCH')
            return expected_from_server(identifier,require_fresh=False,require_latest=False)
        def writer(path,ledger):
            history=self.history()
            # Retain proofs only for current server generations. This removes
            # own receipt metadata, never backup data. Bound storage at eight slots.
            from exporter import inventory,ROOT as BACKUPS
            known={r['name'] for r in inventory(BACKUPS)['backups']}
            history['records']={k:v for k,v in history['records'].items() if k in known}
            history['records'][backup_id]=ledger
            if len(history['records'])>8: raise Refused('HISTORICAL_RECEIPT_LIMIT')
            parent.writer(parent.root/'history.json',history)
        super().__init__(parent.root,parent.storage_ids,expected,parent.verifier,writer)

    def history(self):
        path=self.root/'history.json'
        if not path.exists(): return {'schemaVersion':1,'records':{}}
        private_root_file(path)
        value=small_json(path,32768)
        if (set(value)!={'schemaVersion','records'} or type(value['schemaVersion']) is not int or value['schemaVersion']!=1
                or not isinstance(value['records'],dict) or len(value['records'])>8
                or any(not BACKUP.fullmatch(k) for k in value['records'])):
            raise Refused('INVALID_HISTORICAL_RECEIPTS')
        return value

    def ledger(self):
        value=self.history()['records'].get(self.backup_id,{'schemaVersion':1,'channels':{}})
        # Same strict parser as the latest ledger, with no disk path substitution.
        # Validate by an explicit shared parser, never monkeypatch global state.
        return validate_ledger_value(value,self.storage_ids)

    def receive(self,envelope,clock):
        result=super().receive(envelope,clock)
        if envelope['payload']['result']=='FAILED':
            self.parent.rotation().run(dry_run=True,only_id=self.backup_id)
        return result


def validate_policy(policy, line):
    if policy.get('managedBy') != 'comic-diary-offsite-v1' or type(policy.get('enabled')) is not bool:
        raise Refused('INVALID_PUBLIC_RECEIPT_POLICY')
    if set(policy) != {'schemaVersion','managedBy','enabled','storageIds','signerSha256'} or type(policy['schemaVersion']) is not int or policy['schemaVersion'] != 1:
        raise Refused('INVALID_PUBLIC_RECEIPT_POLICY')
    # Pin a single Ed25519 public key, principal and namespace, not arbitrary
    # allowed_signers options/commands or a key type chosen by a request.
    import base64, hashlib, struct
    match = re.fullmatch(r'comic-diary-backup-pc namespaces="comic-diary-offsite-v1" ssh-ed25519 ([A-Za-z0-9+/]+={0,2})\n', line)
    if not match: raise Refused('INVALID_SIGNER_PIN')
    key = base64.b64decode(match[1], validate=True)
    if (len(key) != 51 or key[19:]==bytes(32) or key[:19] != struct.pack('>I',11)+b'ssh-ed25519'+struct.pack('>I',32)
            or hashlib.sha256(key).hexdigest() != policy['signerSha256']):
        raise Refused('INVALID_SIGNER_PIN')
    ids = policy.get('storageIds', {})
    if set(ids) != {'pc', 'cloud'} or not re.fullmatch(r'pc-[a-f0-9]{16}', ids['pc']) or not re.fullmatch(r'gdrive-[a-f0-9]{16}', ids['cloud']):
        raise Refused('INVALID_PUBLIC_RECEIPT_POLICY')
    return ids


@contextlib.contextmanager
def server_receiver(read_only=False):
    """Fixed private paths only. Does not install keys/config or create a listener."""
    import fcntl
    if os.geteuid() != 0:
        raise Refused('RECEIPT_ROOT_REQUIRED')
    private_root_file(POLICY)
    private_root_file(SIGNERS)
    policy = small_json(POLICY, 4096)
    if policy.get('enabled') is not True or policy.get('managedBy') != 'comic-diary-offsite-v1':
        raise Refused('RECEIPTS_NOT_ACTIVATED')
    if SIGNERS.stat().st_size > 4096: raise Refused('INVALID_SIGNER_PIN')
    ids = validate_policy(policy, SIGNERS.read_text(encoding='ascii'))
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
        if not read_only: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ledger = ROOT / 'ledger.json'
        if ledger.exists():
            private_root_file(ledger)
        yield Receiver(ROOT, ids, expected_from_server,
                       lambda e: verify_signature(e, SIGNERS), writer=atomic_state,
                       status_expected=lambda backup:expected_from_server(backup,require_fresh=False))


def read_signed(stream):
    from offsite_model import strict_json_bytes
    return strict_json_bytes(stream.read(16385))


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
