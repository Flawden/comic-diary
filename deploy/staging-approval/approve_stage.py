#!/usr/bin/python3
"""Root-only staging approval. All fallible preparation precedes one rename commit.

No deployment, container execution, database operation, image pruning or production path.
CLI root and Docker socket are fixed; dependency injection is only an internal test seam.
"""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import uuid

ROOT = Path('/opt/dracoteka-staging')
REPOSITORY = 'ghcr.io/flawden/comic-diary-stage'
SOURCE = 'https://github.com/Flawden/comic-diary'
DOCKER = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']
SHA = re.compile(r'[a-f0-9]{40}')
DIGEST = re.compile(r'sha256:[a-f0-9]{64}')
MAX_JSON = 16384


class ApprovalError(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise ApprovalError(reason)


def arguments(argv):
    require(len(argv) in (2, 3), 'ARGUMENT_COUNT')
    sha, digest = argv[:2]
    require(isinstance(sha, str) and SHA.fullmatch(sha) is not None, 'INVALID_SHA')
    require(isinstance(digest, str) and DIGEST.fullmatch(digest) is not None, 'INVALID_DIGEST')
    require(len(argv) == 2 or argv[2] == 'migrate', 'INVALID_MODE')
    return sha, digest, len(argv) == 3


def unique_object(items):
    result = {}
    for key, value in items:
        require(key not in result, 'DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def record(raw, approved=False):
    try:
        value = json.loads(raw, object_pairs_hook=unique_object)
    except (ValueError, UnicodeError) as error:
        raise ApprovalError('INVALID_JSON') from error
    require(isinstance(value, dict), 'INVALID_RECORD')
    require(isinstance(value.get('sha'), str) and SHA.fullmatch(value['sha']), 'INVALID_RECORD_SHA')
    require(isinstance(value.get('digest'), str) and DIGEST.fullmatch(value['digest']), 'INVALID_RECORD_DIGEST')
    keys = {'sha', 'digest'}
    if approved:
        allowed = value.get('schemaMigrationsAllowed')
        require(type(allowed) is bool, 'INVALID_SCHEMA_PERMISSION')
        keys.add('schemaMigrationsAllowed')
        if allowed:
            keys.add('schemaUpgradeFrom')
            previous = value.get('schemaUpgradeFrom')
            require(isinstance(previous, str) and SHA.fullmatch(previous) and previous != value['sha'], 'INVALID_SCHEMA_SOURCE')
    require(set(value) == keys, 'UNEXPECTED_RECORD_FIELDS')
    return value


def fingerprint(info):
    return (info.st_dev, info.st_ino, info.st_uid, info.st_gid, info.st_mode,
            info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def directory(path):
    require(path.resolve() == path, 'DIRECTORY_SYMLINK')
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022, 'UNTRUSTED_DIRECTORY')
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        require(fingerprint(os.fstat(fd)) == fingerprint(info), 'DIRECTORY_CHANGED')
        return fd
    except BaseException:
        os.close(fd)
        raise


def blob(parent, name, private=True):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1,
                'UNTRUSTED_FILE')
        require((stat.S_IMODE(before.st_mode) in (0o400, 0o600) if private else not before.st_mode & 0o022 and before.st_mode & 0o400) and before.st_size <= MAX_JSON, 'UNSAFE_FILE_MODE_OR_SIZE')
        raw = bytearray()
        while len(raw) <= MAX_JSON:
            chunk = os.read(fd, MAX_JSON + 1 - len(raw))
            if not chunk:
                break
            raw.extend(chunk)
        require(len(raw) <= MAX_JSON and fingerprint(before) == fingerprint(os.fstat(fd)), 'FILE_CHANGED_OR_OVERSIZED')
        return bytes(raw), before
    finally:
        os.close(fd)


def docker(args):
    try:
        result = subprocess.run(DOCKER + args, check=False, capture_output=True, timeout=900,
                                env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': '/root',
                                     'DOCKER_CONFIG': '/root/.docker', 'LC_ALL': 'C.UTF-8'})
    except (OSError, subprocess.SubprocessError) as error:
        raise ApprovalError('DOCKER_COMMAND_FAILED') from error
    require(result.returncode == 0, 'DOCKER_COMMAND_FAILED')
    return result.stdout


def inspected(raw, sha, digest):
    require(isinstance(raw, bytes) and len(raw) <= 2 * 1024**2, 'INVALID_INSPECT_SIZE')
    try:
        items = json.loads(raw, object_pairs_hook=unique_object)
    except (ValueError, UnicodeError) as error:
        raise ApprovalError('INVALID_INSPECT_JSON') from error
    require(isinstance(items, list) and len(items) == 1 and isinstance(items[0], dict), 'INVALID_INSPECT_RECORD')
    image = items[0]
    require(image.get('Id') == digest and image.get('Os') == 'linux' and image.get('Architecture') == 'amd64', 'IMAGE_ID_OR_PLATFORM_MISMATCH')
    refs = image.get('RepoDigests')
    require(isinstance(refs, list) and REPOSITORY + '@' + digest in refs, 'REGISTRY_BINDING_MISMATCH')
    config = image.get('Config')
    require(isinstance(config, dict), 'IMAGE_CONFIG_REQUIRED')
    labels = config.get('Labels')
    require(isinstance(labels, dict) and labels.get('org.opencontainers.image.revision') == sha
            and labels.get('org.opencontainers.image.source') == SOURCE, 'OCI_IDENTITY_MISMATCH')
    env = config.get('Env')
    require(isinstance(env, list) and all(isinstance(v, str) for v in env), 'IMAGE_ENV_REQUIRED')
    require([v for v in env if v.startswith('COMIC_DIARY_BUILD_SHA=')] == ['COMIC_DIARY_BUILD_SHA=' + sha], 'BUILD_SHA_MISMATCH')


def prepared_file(parent, name, data, old, checkpoint, label, owned):
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    owned.append((parent, name))
    try:
        checkpoint(label + '_created')
        offset = 0
        while offset < len(data):
            written = os.write(fd, data[offset:])
            require(written > 0, 'SHORT_WRITE')
            offset += written
        checkpoint(label + '_written')
        os.fchown(fd, old.st_uid, old.st_gid)
        os.fchmod(fd, stat.S_IMODE(old.st_mode))
        checkpoint(label + '_metadata')
        os.fsync(fd)
        checkpoint(label + '_synced')
    finally:
        os.close(fd)
    check, info = blob(parent, name)
    require(check == data and (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)) ==
            (old.st_uid, old.st_gid, stat.S_IMODE(old.st_mode)), 'PREPARED_FILE_MISMATCH')
    checkpoint(label + '_verified')


def _approve_at(argv, root=ROOT, run=docker, checkpoint=lambda _: None):
    sha, digest, migrate = arguments(argv)
    require(os.geteuid() == 0, 'ROOT_REQUIRED')
    root = Path(root)
    # CLI never accepts a root/path/host override.
    parent = lock = backups = None
    staged = '.approval-' + uuid.uuid4().hex + '.tmp'
    backup_tmp = '.previous-' + uuid.uuid4().hex + '.tmp'
    backup_name = 'approval-' + uuid.uuid4().hex + '.json'
    owned = []
    try:
        parent = directory(root)
        marker, _ = blob(parent, 'G3_OWNED', private=False)
        require(marker == b'staging-preparation-v1\n', 'WRONG_STAGING_SCOPE')
        lock = os.open('operation.lock', os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=parent)
        info = os.fstat(lock)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
                and stat.S_IMODE(info.st_mode) == 0o600, 'UNTRUSTED_OPERATION_LOCK')
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ApprovalError('OPERATION_LOCK_BUSY') from error
        checkpoint('locked')
        previous, old = blob(parent, 'approved.json')
        record(previous, approved=True)
        release_raw, release_info = blob(parent, 'release.json')
        current = record(release_raw)
        require(not migrate or current['sha'] != sha, 'MIGRATION_SOURCE_EQUALS_TARGET')
        checkpoint('validated')
        reference = REPOSITORY + '@' + digest
        run(['image', 'pull', reference])
        checkpoint('pulled')
        inspected(run(['image', 'inspect', reference]), sha, digest)
        inspected(run(['image', 'inspect', digest]), sha, digest)
        checkpoint('image_verified')
        value = {'sha': sha, 'digest': digest, 'schemaMigrationsAllowed': migrate}
        if migrate:
            value['schemaUpgradeFrom'] = current['sha']
        data = (json.dumps(value, sort_keys=True) + '\n').encode('utf-8')
        prepared_file(parent, staged, data, old, checkpoint, 'candidate', owned)
        try:
            os.mkdir('approval-backups', mode=0o700, dir_fd=parent)
        except FileExistsError:
            pass
        backups = directory(root / 'approval-backups')
        binfo = os.fstat(backups)
        require(stat.S_IMODE(binfo.st_mode) == 0o700 and binfo.st_dev == old.st_dev, 'UNSAFE_BACKUP_DIRECTORY')
        prepared_file(backups, backup_tmp, previous, old, checkpoint, 'backup', owned)
        os.link(backup_tmp, backup_name, src_dir_fd=backups, dst_dir_fd=backups, follow_symlinks=False)
        os.unlink(backup_tmp, dir_fd=backups)
        saved, _ = blob(backups, backup_name)
        require(saved == previous, 'BACKUP_VERIFY_FAILED')
        os.fsync(backups)
        checkpoint('backup_durable')
        os.fsync(parent)
        check, now = blob(parent, 'approved.json')
        require(check == previous and fingerprint(now) == fingerprint(old), 'APPROVAL_CHANGED')
        check_release, now_release = blob(parent, 'release.json')
        require(check_release == release_raw and fingerprint(now_release) == fingerprint(release_info), 'RELEASE_CHANGED')
        # Construct the result before the sole commit point: no fallible work follows rename.
        result = {'status': 'COMMITTED', 'backup': backup_name,
                  'previousSHA256': hashlib.sha256(previous).hexdigest(),
                  'approvalSHA256': hashlib.sha256(data).hexdigest()}
        checkpoint('before_commit')
        os.replace(staged, 'approved.json', src_dir_fd=parent, dst_dir_fd=parent)
        return result
    finally:
        # A cleanup failure must never turn a committed approval into a reported failure.
        for fd, name in owned:
            if fd is not None:
                try:
                    os.unlink(name, dir_fd=fd)
                except OSError:
                    pass
        for fd in [backups, lock, parent]:
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass


def main(argv):
    try:
        _approve_at(argv)
        return 0
    except ApprovalError as error:
        print('APPROVAL_NOT_COMMITTED_' + str(error), file=sys.stderr)
        return 75 if str(error) == 'OPERATION_LOCK_BUSY' else 1
    except (OSError, ValueError, subprocess.SubprocessError):
        print('APPROVAL_NOT_COMMITTED_IO_OR_METADATA_ERROR', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
