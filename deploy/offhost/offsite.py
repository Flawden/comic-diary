#!/usr/bin/env python3
"""Append-only encrypted offsite delivery layered on existing BackupPull.

Default profile is OFF. Connecting/authorizing Drive is an owner operation.
Source retention, scheduler and server configuration are never changed here.
"""
import argparse
import contextlib
import datetime as dt
import json
import os
from pathlib import Path
import re
import shutil
import sys
import time

from offsite_cloud import RcloneCrypt, NetworkFailure, encrypted_size
from offsite_model import (Refused, atomic_json, canonical, digest_bytes,
                           file_hash, small_json, stamp, verified_legacy, verified_production,
                           production_manifest, LEGACY, HEX)
from offsite_model import private_windows_path


def now():
    return dt.datetime.now(dt.timezone.utc)


def validate_profile(profile):
    required = {'managedBy', 'enabled', 'pcRoot', 'legacyRoot', 'stateRoot', 'pythonExe',
                'rcloneExe', 'rcloneSha256', 'encryptedRcloneConfig', 'configPassDpapiFile',
                'cryptRemote', 'quotaRemote', 'storageId', 'maxRepositoryBytes',
                'quotaReserveBytes', 'receiptTransportEnabled'}
    if (not isinstance(profile, dict) or set(profile) != required
            or profile.get('managedBy') != 'comic-diary-offsite-v1'
            or type(profile.get('enabled')) is not bool
            or profile.get('receiptTransportEnabled') is not False):
        # No unreviewed receipt write capability is silently introduced on SSH.
        raise Refused('UNRECOGNIZED_OR_UNAPPROVED_PROFILE')
    for key in ('pcRoot', 'legacyRoot', 'stateRoot', 'pythonExe', 'rcloneExe',
                'encryptedRcloneConfig', 'configPassDpapiFile'):
        if not isinstance(profile.get(key), str) or not re.match(r'^[A-Za-z]:[\\/]', profile[key]):
            raise Refused('LOCAL_WINDOWS_PROFILE_PATH_REQUIRED')
    if (type(profile['maxRepositoryBytes']) is not int or profile['maxRepositoryBytes'] <= 0
            or type(profile['quotaReserveBytes']) is not int or profile['quotaReserveBytes'] < 0):
        raise Refused('INVALID_QUOTA_POLICY')


@contextlib.contextmanager
def exclusive(path):
    """Existing Pull-Backups uses the same .pull.lock with FileShare.None."""
    path = Path(path)
    for parent in (path, *path.parents):
        if parent.is_symlink() or (hasattr(parent, 'is_junction') and parent.is_junction()):
            raise Refused('LINKED_LOCK')
    if path.exists():
        from offsite_model import safe_file
        safe_file(path)
    stream = path.open('a+b')
    try:
        if os.name == 'nt':
            import msvcrt
            stream.seek(0)
            if stream.read(1) == b'':
                stream.write(b'\0')
                stream.flush()
            stream.seek(0)
            try:
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise Refused('ANOTHER_PULL_OR_OFFSITE_CYCLE_RUNNING') from None
        else:
            import fcntl
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Refused('ANOTHER_PULL_OR_OFFSITE_CYCLE_RUNNING') from None
        yield
    finally:
        stream.close()


def sources(pc_root, legacy_root):
    pc_root = Path(pc_root)
    if (pc_root / '.managed-v1').read_text(encoding='utf-8-sig').strip() != 'comic-diary-windows-pull-v1':
        raise Refused('UNMANAGED_BACKUPPULL_ROOT')
    groups = [verified_production(p) for p in sorted(pc_root.glob('backup-*')) if p.is_dir()]
    if not groups:
        raise Refused('NO_VERIFIED_PC_BACKUPS')
    if legacy_root:
        groups.append(verified_legacy(legacy_root))
    return groups


def retry(action, sleeper=time.sleep):
    """Only transport failures retry; hash/config/authenticity errors never do."""
    for attempt in range(3):
        try:
            return action()
        except NetworkFailure:
            if attempt == 2:
                raise
            sleeper(2**attempt)


def quota_budget(cloud, inventory, groups, cap, reserve):
    if type(cap) is not int or cap <= 0 or type(reserve) is not int or reserve < 0:
        raise Refused('INVALID_QUOTA_POLICY')
    quota = retry(cloud.quota)
    if not all(type(quota.get(k)) is int and quota[k] >= 0 for k in ('total', 'used', 'free')):
        raise Refused('CLOUD_QUOTA_UNKNOWN')
    pending = {}
    for manifest, _ in groups:
        for row in manifest['files']:
            key = 'objects/' + row['sha256']
            if key in inventory:
                if inventory[key] != row['size']:
                    raise Refused('EXISTING_OBJECT_SIZE_MISMATCH')
            else:
                pending[key] = row['size']
    # Reserve bounded manifest overhead, including encrypted names/directories.
    needed = sum(encrypted_size(n) for n in pending.values()) + len(groups) * 65536
    current = sum(encrypted_size(n) for n in inventory.values())
    if needed + reserve > quota['free'] or current + needed > cap:
        raise Refused('INSUFFICIENT_CLOUD_QUOTA_NO_UPLOAD')
    return {'provider': quota, 'estimatedNewEncryptedBytes': needed,
            'estimatedCurrentEncryptedBytes': current, 'capBytes': cap, 'reserveBytes': reserve}


def cycle(groups, cloud, state_root, cap, reserve, clock=now, sleeper=time.sleep, force_verify=False):
    """Manifest is the last immutable commit. Failed transfers never yield VERIFIED."""
    state_root = Path(state_root)
    state_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if state_root.is_symlink():
        raise Refused('LINKED_STATE_ROOT')
    inventory = retry(cloud.objects, sleeper)
    budget = quota_budget(cloud, inventory, groups, cap, reserve)
    verified_in_cycle = set()
    proofs = []
    for manifest, paths in groups:
        manifest_bytes = canonical(manifest)
        manifest_sha = digest_bytes(manifest_bytes)
        state_path = state_root / (manifest_sha + '.json')
        previous = small_json(state_path) if state_path.exists() else {}
        commit_key = 'manifests/' + manifest['id'] + '/' + manifest_sha + '.json'
        # A cache never renews verification time. Presence of all immutable
        # object names/sizes is required even for a still-fresh cached result.
        fresh = False
        if previous.get('result') == 'VERIFIED' and previous.get('storageId') == cloud.storage:
            age = clock() - stamp(previous['verifiedAt'])
            fresh = dt.timedelta(0) <= age < dt.timedelta(hours=24)
        present = inventory.get(commit_key) == len(manifest_bytes) and all(
            inventory.get('objects/' + f['sha256']) == f['size'] for f in manifest['files'])
        if fresh and present and not force_verify:
            proofs.append(previous)
            continue
        progress = {'schemaVersion': 1, 'kind': manifest['kind'], 'backupId': manifest['id'],
                    'manifestSha256': manifest_sha, 'storageId': cloud.storage,
                    'result': 'PENDING', 'startedAt': clock().isoformat()}
        atomic_json(state_path, progress)
        try:
            for row in manifest['files']:
                key = 'objects/' + row['sha256']
                source = paths[row['name']]
                # Sources were checked before the cycle; bind each actual upload
                # to the same bytes again if a long-running cycle changed them.
                if source.stat().st_size != row['size'] or file_hash(source) != row['sha256']:
                    raise Refused('SOURCE_CHANGED_BEFORE_UPLOAD')
                if key not in inventory:
                    retry(lambda: cloud.upload(source, key), sleeper)
                    inventory[key] = row['size']
                if key not in verified_in_cycle:
                    retry(lambda: cloud.verify_download(key, row['size'], row['sha256']), sleeper)
                    verified_in_cycle.add(key)
            local_commit = state_root / (manifest_sha + '.manifest.json')
            # Small public metadata only; no extra full backup or archive file.
            atomic_json(local_commit, manifest)
            if commit_key not in inventory:
                retry(lambda: cloud.upload(local_commit, commit_key), sleeper)
                inventory[commit_key] = len(manifest_bytes)
            retry(lambda: cloud.verify_download(commit_key, len(manifest_bytes), manifest_sha), sleeper)
            if hasattr(cloud, 'privacy_check'):
                retry(cloud.privacy_check, sleeper)
            progress.update(result='VERIFIED', verifiedAt=clock().isoformat(),
                            verification='FULL_DECRYPTED_DOWNLOAD_SIZE_AND_SHA256',
                            committedManifest=commit_key)
            atomic_json(state_path, progress)
            proofs.append(progress)
        except Exception as error:
            reason = 'TRANSFER_FAILED' if isinstance(error, NetworkFailure) else 'INTEGRITY_OR_SOURCE_CHECK_FAILED'
            progress.update(result='FAILED', reason=reason, failedAt=clock().isoformat())
            atomic_json(state_path, progress)
            raise Refused(reason) from None
    return {'status': 'PASS', 'quota': budget, 'copies': proofs,
            'cloudDeletionPerformed': False, 'localBackupDeletionPerformed': False}


def restore_verified(manifest, cloud, destination):
    """Fresh private PC/recovery destination; never extract to production paths."""
    if manifest.get('kind') == 'production':
        clean = production_manifest({'name': manifest.get('id'), 'completedAt': manifest.get('completedAt'),
                                     'files': manifest.get('files', [])})
        if canonical(clean) != canonical(manifest):
            raise Refused('INVALID_RESTORE_MANIFEST')
    elif manifest.get('kind') == 'legacy':
        names = {'archives/' + label + '/' + ('previous-f7bf7a8-image.tar.gz'
                 if label == LEGACY[-1] else 'production-image.tar.gz') for label in LEGACY}
        names |= {'MANIFEST.json', 'SHA256SUMS.txt', 'RESTORE_RU.md', 'VERIFY_ARCHIVES.py'}
        if (set(manifest) != {'schemaVersion', 'kind', 'id', 'files'} or manifest['schemaVersion'] != 1
                or manifest['id'] != 'legacy-20261203' or len(manifest['files']) != 11
                or {f.get('name') for f in manifest['files']} != names
                or any(type(f.get('size')) is not int or f['size'] <= 0 or not HEX.fullmatch(f.get('sha256', ''))
                       for f in manifest['files'])):
            raise Refused('INVALID_LEGACY_RESTORE_MANIFEST')
    else:
        raise Refused('UNRECOGNIZED_RESTORE_MANIFEST')
    destination = Path(destination)
    for parent in (destination, *destination.parents):
        if parent.is_symlink() or (hasattr(parent, 'is_junction') and parent.is_junction()):
            raise Refused('LINKED_RESTORE_DESTINATION')
    if destination.exists() or destination.is_symlink():
        raise Refused('RESTORE_DIRECTORY_EXISTS')
    total = sum(row['size'] for row in manifest['files'])
    if shutil.disk_usage(destination.parent).free < total + 512 * 1024**2:
        raise Refused('INSUFFICIENT_RESTORE_SPACE')
    destination.mkdir(mode=0o700)
    for row in manifest['files']:
        relative = Path(row['name'])
        if relative.is_absolute() or '..' in relative.parts or '\\' in row['name']:
            raise Refused('UNSAFE_RESTORE_PATH')
        target = destination / relative
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        cloud.verify_download('objects/' + row['sha256'], row['size'], row['sha256'], target)
    return {'status': 'PASS', 'scope': 'cloud download/decryption and exact checksums; PostgreSQL drill is separate'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', required=True)
    parser.add_argument('--audit', action='store_true')
    parser.add_argument('--authorized-live', action='store_true')
    parser.add_argument('--force-verify', action='store_true', help='New complete read-back; required after a fresh receipt challenge')
    args = parser.parse_args()
    profile = small_json(args.config)
    validate_profile(profile)
    pc_root = Path(profile['pcRoot'])
    state_root = Path(profile['stateRoot']).absolute()
    legacy_root = Path(profile['legacyRoot']).absolute() if profile.get('legacyRoot') else None
    if state_root.is_relative_to(pc_root.absolute()) or (legacy_root and state_root.is_relative_to(legacy_root)):
        raise Refused('STATE_MUST_NOT_BE_INSIDE_SOURCE')
    state_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    private_windows_path(state_root)
    private_windows_path(args.config)
    # No scheduled task or retention settings are touched. Both lock orders are fixed.
    with exclusive(state_root / '.offsite.lock'), exclusive(pc_root / '.pull.lock'):
        groups = sources(pc_root, legacy_root)
        if args.audit:
            print(json.dumps({'status': 'AUDIT', 'groups': len(groups),
                              'bytes': sum(f['size'] for m, _ in groups for f in m['files']),
                              'realCloudCalls': 0}))
            return
        if not args.authorized_live or profile.get('enabled') is not True:
            raise Refused('OWNER_CLOUD_ACTIVATION_REQUIRED')
        cloud = RcloneCrypt(profile)
        try:
            result = cycle(groups, cloud, state_root,
                           profile['maxRepositoryBytes'], profile['quotaReserveBytes'], force_verify=args.force_verify)
            atomic_json(state_root / 'last-cycle.json', result)
            print(json.dumps({'status': result['status'], 'verifiedCopies': len(result['copies']),
                              'location': cloud.storage, 'receiptDelivery': 'NOT_YET_DELIVERED'}))
        finally:
            cloud.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Exception strings may contain provider URLs, credentials or filenames.
        print(json.dumps({'status': 'FAILED', 'reason': 'OFFSITE_FAILED'}))
        sys.exit(1)
