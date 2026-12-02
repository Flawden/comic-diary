"""Verified scratch only. Backups and historical directories are not delete roots.

New producers allocate a private UUID operation under SCRATCH and register an
immutable operation identity. Merely looking old/large or having a familiar
directory name never makes a historical resource eligible.
"""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import tarfile

from retention_policy import UnsafeFacts, timestamp, MANAGED, FINGERPRINT

SCRATCH = Path('/var/lib/comic-diary-disk-guard/scratch')
BUNDLES = Path('/opt/comic-diary/backups')
UUID = re.compile(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\Z')
FILE = re.compile(r'[A-Za-z0-9_.-]+\Z')
STATES = ('SUCCEEDED', 'FAILED', 'INTERRUPTED')
CORE = ('database.dump', 'media.tar.gz', 'media-manifest.json', 'restore-report.json', 'SHA256SUMS')


def unlinked(path):
    path = Path(path)
    if not path.is_absolute() or any(p.is_symlink() for p in (path, *path.parents)):
        raise UnsafeFacts('LINKED_OR_RELATIVE_ARTIFACT_PATH')
    return path


def file_hash(path):
    path = unlinked(path)
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise UnsafeFacts('SPECIAL_OR_HARDLINKED_ARTIFACT')
        digest = hashlib.sha256()
        for data in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(data)
        return digest.hexdigest()


def verify_bundle(record, bundle_root=BUNDLES):
    bundle = record.get('bundle')
    if not isinstance(bundle, dict):
        raise UnsafeFacts('MISSING_PRESERVED_BUNDLE')
    root = unlinked(bundle.get('root', ''))
    allowed = unlinked(bundle_root)
    if root == allowed or not root.is_relative_to(allowed) or not root.is_dir():
        raise UnsafeFacts('INVALID_PRESERVED_BUNDLE_ROOT')
    hashes = bundle.get('hashes')
    if not isinstance(hashes, dict) or not set(CORE).issubset(hashes):
        raise UnsafeFacts('INCOMPLETE_PRESERVED_BUNDLE')
    for name, expected in hashes.items():
        if not FILE.fullmatch(name) or name in ('.', '..') or not FINGERPRINT.fullmatch(expected):
            raise UnsafeFacts('INVALID_PRESERVED_BUNDLE_FILE')
        if file_hash(root / name) != expected:
            raise UnsafeFacts('PRESERVED_BUNDLE_CHECKSUM_MISMATCH')
    # Checksum files must refer only to preserved root files, never scratch.
    for line in (root / 'SHA256SUMS').read_text(encoding='ascii').splitlines():
        match = re.fullmatch(r'([a-f0-9]{64}) [ *]([A-Za-z0-9_.-]+)', line)
        if not match or match[2] not in hashes or match[1] != hashes[match[2]]:
            raise UnsafeFacts('CHECKSUM_DEPENDS_ON_UNPRESERVED_PATH')
    report = json.loads((root / 'restore-report.json').read_text(encoding='utf-8'))
    if (report.get('status') != 'PASS' or report.get('requiresExpandedMedia') is not False or
            report.get('operationId') != record['id']):
        raise UnsafeFacts('RESTORE_REPORT_NOT_INDEPENDENT')
    return root


def archive_matches(archive_path, folder):
    """Stream actual bytes, including EOF/length, rather than trusting filenames."""
    folder = unlinked(folder)
    actual, archived = set(), set()
    for path in folder.rglob('*'):
        unlinked(path)
        info = path.lstat()
        if stat.S_ISREG(info.st_mode) and info.st_nlink == 1:
            actual.add(path.relative_to(folder).as_posix())
        elif not stat.S_ISDIR(info.st_mode):
            raise UnsafeFacts('SPECIAL_OR_HARDLINKED_MEDIA_COPY')
    with tarfile.open(archive_path, 'r:gz') as archive:
        for member in archive:
            name = PurePosixPath(member.name)
            if name.is_absolute() or '..' in name.parts or not (member.isfile() or member.isdir()):
                raise UnsafeFacts('UNSAFE_MEDIA_ARCHIVE')
            if member.isdir():
                continue
            normalized = name.as_posix()
            if normalized in archived:
                raise UnsafeFacts('MEDIA_ARCHIVE_MEMBERS_DIFFER')
            archived.add(normalized)
            # A previous interrupted rmtree may already have removed part of a
            # verified copy. Every remaining byte must match; missing archived
            # files cannot contain unique data and need not be reconstructed.
            if normalized not in actual:
                continue
            path = folder / normalized
            descriptor = os.open(unlinked(path), os.O_RDONLY | os.O_NOFOLLOW)
            with os.fdopen(descriptor, 'rb') as disk, archive.extractfile(member) as saved:
                while True:
                    left, right = disk.read(1024 * 1024), saved.read(1024 * 1024)
                    if left != right:
                        raise UnsafeFacts('MEDIA_COPY_BYTES_DIFFER')
                    if not left:
                        break
    if not actual.issubset(archived):
        raise UnsafeFacts('MEDIA_COPY_CONTAINS_UNARCHIVED_DATA')


def normalize_mount(value):
    return re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1], 8)), value)


def path_inside(value, folder):
    if not value.startswith('/'):
        return False
    value = value.removesuffix(' (deleted)')
    candidate = Path(value)
    return candidate == folder or candidate.is_relative_to(folder)


def busy(folder, docker_sources, proc=Path('/proc')):
    folder = unlinked(folder)
    for value in docker_sources:
        source = Path(value)
        if source == folder or source.is_relative_to(folder) or folder.is_relative_to(source):
            return True
    # A nested host mount, open fd, cwd, executable or memory map blocks cleanup.
    for line in (proc / '1/mountinfo').read_text().splitlines():
        fields = line.split()
        if len(fields) < 6:
            raise UnsafeFacts('MOUNT_INVENTORY_UNREADABLE')
        if path_inside(normalize_mount(fields[4]), folder):
            return True
    for process in proc.iterdir():
        if not process.name.isdigit():
            continue
        try:
            for entry in (process / 'cwd', process / 'exe', *(process / 'fd').iterdir()):
                try:
                    if path_inside(os.readlink(entry), folder):
                        return True
                except FileNotFoundError:
                    continue
            for line in (process / 'maps').read_text().splitlines():
                fields = line.split(maxsplit=5)
                if len(fields) == 6 and path_inside(fields[5], folder):
                    return True
        except FileNotFoundError:
            continue  # A process exited during the observation.
        except OSError:
            raise UnsafeFacts('OPEN_FILE_INVENTORY_UNREADABLE') from None
    return False


def eligible(record, now, scratch=SCRATCH):
    if (not isinstance(record, dict) or record.get('managedBy') != MANAGED or
            not UUID.fullmatch(record.get('id', '')) or record.get('purpose') != 'full-restore'):
        raise UnsafeFacts('UNKNOWN_OPERATION_PROVENANCE')
    if record.get('state') not in STATES or record.get('keep') is not False:
        raise UnsafeFacts('OPERATION_ACTIVE_OR_PINNED')
    if timestamp(record.get('expiresAt')) > now or timestamp(record.get('createdAt')) > now:
        raise UnsafeFacts('OPERATION_RETENTION_NOT_EXPIRED')
    root = unlinked(scratch) / record['id']
    unlinked(root)
    if not root.is_dir():
        raise UnsafeFacts('OPERATION_SCRATCH_MISSING')
    info = root.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise UnsafeFacts('UNSAFE_OPERATION_OWNERSHIP')
    # Every byte outside these two explicitly registered media copies is kept.
    if any(p.name not in ('captured-media', 'restored-media', '.managed.json') for p in root.iterdir()):
        raise UnsafeFacts('UNREGISTERED_SCRATCH_CONTENT')
    marker = root / '.managed.json'
    if marker.is_symlink() or json.loads(marker.read_text()) != {'managedBy': MANAGED, 'id': record['id']}:
        raise UnsafeFacts('OPERATION_IDENTITY_MISMATCH')
    return root


def clean_media_copies(record, now, docker_sources, scratch=SCRATCH, bundle_root=BUNDLES,
                      dry_run=True, busy_check=busy):
    result = {'id': record.get('id'), 'kind': 'expanded-media', 'action': 'KEEP', 'removed': []}
    try:
        root = eligible(record, now, scratch)
        bundle = verify_bundle(record, bundle_root)
        targets = []
        for name in ('captured-media', 'restored-media'):
            folder = root / name
            if not folder.exists() and not folder.is_symlink():
                continue  # Safely resume after a partial earlier cleanup.
            unlinked(folder)
            if not folder.is_dir() or busy_check(folder, docker_sources):
                raise UnsafeFacts('ARTIFACT_OPEN_OR_MOUNTED')
            archive_matches(bundle / 'media.tar.gz', folder)
            info = folder.stat()
            targets.append((name, info.st_dev, info.st_ino, info.st_mtime_ns))
        result['action'] = 'WOULD_DELETE' if dry_run and targets else 'ALREADY_CLEAN' if not targets else 'DELETE'
        result['targets'] = [str(root / name) for name, *_ in targets]
        if dry_run:
            return result
        if not getattr(shutil.rmtree, 'avoids_symlink_attacks', False):
            raise UnsafeFacts('SAFE_DIRECTORY_REMOVAL_UNAVAILABLE')
        descriptor = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            for name, device, inode, modified in targets:
                folder = root / name
                unlinked(folder)
                info = folder.stat()
                if (info.st_dev, info.st_ino, info.st_mtime_ns) != (device, inode, modified):
                    raise UnsafeFacts('ARTIFACT_CHANGED_SINCE_PLAN')
                verify_bundle(record, bundle_root)
                if busy_check(folder, docker_sources):
                    raise UnsafeFacts('ARTIFACT_BECAME_BUSY')
                archive_matches(bundle / 'media.tar.gz', folder)
                final = folder.stat()
                if (final.st_dev, final.st_ino, final.st_mtime_ns) != (device, inode, modified):
                    raise UnsafeFacts('ARTIFACT_CHANGED_BEFORE_REMOVAL')
                shutil.rmtree(name, dir_fd=descriptor)
                result['removed'].append(str(folder))
                verify_bundle(record, bundle_root)
        finally:
            os.close(descriptor)
        result['action'] = 'REMOVED' if result['removed'] else 'ALREADY_CLEAN'
    except Exception as error:
        result['action'] = 'PARTIAL' if result['removed'] else 'KEEP'
        result['reason'] = str(error) if isinstance(error, UnsafeFacts) else type(error).__name__
    return result
