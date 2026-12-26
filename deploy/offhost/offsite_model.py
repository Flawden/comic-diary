"""Exact-byte backup inventory. No credentials, uploads or deletion here."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import subprocess

BACKUP = re.compile(r'backup-\d{8}T\d{6}Z-[0-9a-f]{8}\Z')
HEX = re.compile(r'[a-f0-9]{64}\Z')
CORE = ('database.dump', 'media.tar.gz', 'backup.json', 'media-manifest.json', 'dump-list.txt')
FILES = CORE + ('SHA256SUMS', 'SUCCESS.json')
LEGACY = (
    'account0053-20261122', 'appearance0052-20261122',
    'beta-invitations-0051-20261121', 'work-presentation-0050-20261121',
    'reviews0049-integration-20261121', 'auth01-0048-drill-20261120',
    'auth01-0047-drill-20261120',
)


class Refused(ValueError):
    """Only constant, nonsecret reason codes may be reported."""


def encrypted_config_header(prefix):
    """Match rclone 1.76 first non-comment line, bounded to 4096 bytes.

    Native OAuth refresh rewrites encrypted configs with leading comments.
    A later marker after a plaintext section must never be accepted.
    Successful decryption is still separately checked by the pinned rclone.
    """
    if not isinstance(prefix, bytes) or len(prefix) > 4096:
        return False
    for line in prefix.splitlines():
        line = line.strip()
        if not line or line.startswith((b'#', b';')):
            continue
        return line == b'RCLONE_ENCRYPT_V0:'
    return False


def private_windows_path(path):
    """Read-only ACL check; never silently changes permissions or inherits secrets."""
    if os.name != 'nt':
        raise Refused('WINDOWS_PRIVATE_STORAGE_REQUIRED')
    path = Path(path).absolute()
    for parent in (path, *path.parents):
        if parent.is_symlink() or parent.is_junction():
            raise Refused('LINKED_PRIVATE_PATH')
    if not path.exists():
        raise Refused('PRIVATE_PATH_NOT_PREPARED')
    powershell = Path(os.environ['SYSTEMROOT']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    code = r'''$ErrorActionPreference='Stop'
$me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$allowed=@($me,'S-1-5-18','S-1-5-32-544')
$acl=Get-Acl -LiteralPath $env:COMIC_DIARY_ACL_CHECK_PATH
foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
 if($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $allowed){exit 7}
}
exit 0
'''
    environment = {k: v for k, v in os.environ.items() if k.upper() in ('SYSTEMROOT', 'WINDIR', 'PATH', 'TEMP', 'TMP')}
    environment['COMIC_DIARY_ACL_CHECK_PATH'] = str(path)
    try:
        result = subprocess.run([str(powershell), '-NoProfile', '-NonInteractive', '-Command', code],
                                env=environment, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused('PRIVATE_ACL_CHECK_UNAVAILABLE') from None
    if result.returncode:
        raise Refused('PRIVATE_ACL_REQUIRED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode()


def digest_bytes(value):
    return hashlib.sha256(value).hexdigest()


def stamp(value):
    try:
        result = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
        if result.tzinfo is None:
            raise ValueError()
        return result
    except (ValueError, TypeError, AttributeError):
        raise Refused('INVALID_TIMESTAMP') from None


def safe_file(path, root=None):
    path = Path(path).absolute()
    if root is not None and not path.is_relative_to(Path(root).absolute()):
        raise Refused('PATH_OUTSIDE_SOURCE')
    for parent in (path, *path.parents):
        if parent.is_symlink() or (hasattr(parent, 'is_junction') and parent.is_junction()):
            raise Refused('LINKED_PATH')
    if not path.is_file() or path.stat().st_nlink != 1:
        raise Refused('NOT_SINGLE_REGULAR_FILE')
    return path


def strict_json_bytes(raw, limit=16384):
    if not isinstance(raw,bytes) or not raw or len(raw)>limit:
        raise Refused('RECEIPT_INPUT_TOO_LARGE')
    def unique(pairs):
        value={}
        for key,item in pairs:
            if key in value:raise Refused('DUPLICATE_RECEIPT_JSON_KEY')
            value[key]=item
        return value
    def nonfinite(_):raise Refused('NON_FINITE_JSON')
    try:
        return json.loads(raw.decode('utf-8-sig'),object_pairs_hook=unique,parse_constant=nonfinite)
    except (ValueError,UnicodeError,RecursionError):
        raise Refused('INVALID_RECEIPT_JSON') from None


def small_json(path, limit=2 * 1024 * 1024):
    path = safe_file(path)
    if path.stat().st_size > limit:
        raise Refused('METADATA_TOO_LARGE')
    try:
        return strict_json_bytes(path.read_bytes(),limit)
    except (ValueError, UnicodeError):
        raise Refused('INVALID_METADATA') from None


def file_hash(path):
    path = safe_file(path)
    first = path.stat()
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b''):
            digest.update(block)
    last = path.stat()
    if (first.st_ino, first.st_dev, first.st_size, first.st_mtime_ns) != (
            last.st_ino, last.st_dev, last.st_size, last.st_mtime_ns):
        raise Refused('SOURCE_CHANGED_DURING_READ')
    return digest.hexdigest()


def production_manifest(raw):
    """Canonical form shared with the receiver's existing exporter.describe()."""
    if not isinstance(raw, dict) or not BACKUP.fullmatch(raw.get('name', '')):
        raise Refused('INVALID_BACKUP_ID')
    stamp(raw.get('completedAt'))
    files = raw.get('files', [])
    if len(files) != 7 or {f.get('name') for f in files} != set(FILES):
        raise Refused('INVALID_BACKUP_FILES')
    clean = []
    for item in files:
        size = item.get('size')
        if type(size) is not int or not 0 < size <= 512 * 1024**3 or not HEX.fullmatch(item.get('sha256', '')):
            raise Refused('INVALID_BACKUP_FILE_METADATA')
        clean.append({'name': item['name'], 'size': size, 'sha256': item['sha256']})
    return {'schemaVersion': 1, 'kind': 'production', 'id': raw['name'],
            'completedAt': raw['completedAt'], 'files': sorted(clean, key=lambda x: x['name'])}


def verified_production(folder):
    folder = Path(folder)
    marker = small_json(folder / '.verified.json')
    if marker.get('managedBy') != 'comic-diary-windows-pull-v1':
        raise Refused('UNRECOGNIZED_PC_BACKUP')
    manifest = production_manifest(marker['backup'])
    if manifest['id'] != folder.name or {p.name for p in folder.iterdir()} != set(FILES) | {'.verified.json'}:
        raise Refused('UNEXPECTED_BACKUP_CONTENTS')
    paths = {}
    for row in manifest['files']:
        path = safe_file(folder / row['name'], folder)
        if path.stat().st_size != row['size'] or file_hash(path) != row['sha256']:
            raise Refused('PC_BACKUP_CHECKSUM_MISMATCH')
        paths[row['name']] = path
    checks = {}
    try:
        for line in (folder / 'SHA256SUMS').read_text(encoding='ascii').splitlines():
            checksum, name = line.split('  ', 1)
            if name in checks or name not in CORE or not HEX.fullmatch(checksum):
                raise ValueError()
            checks[name] = checksum
    except (ValueError, UnicodeError):
        raise Refused('INVALID_SHA256SUMS') from None
    if checks != {f['name']: f['sha256'] for f in manifest['files'] if f['name'] in CORE}:
        raise Refused('SHA256SUMS_DISAGREE')
    success = small_json(folder / 'SUCCESS.json', 4096)
    meta = small_json(folder / 'backup.json')
    if success.get('managedBy') != 'comic-diary-backup-v1' or meta.get('managedBy') != 'comic-diary-backup-v1':
        raise Refused('UNMANAGED_BACKUP_PAYLOAD')
    if stamp(success.get('completedAt')) != stamp(manifest['completedAt']):
        raise Refused('BACKUP_TIME_DISAGREES')
    return manifest, paths


def verified_legacy(root):
    root = Path(root)
    raw = small_json(root / 'MANIFEST.json')
    entries = raw.get('archives', [])
    if raw.get('task') != 'INFRA-LEGACY-01' or len(entries) != 7:
        raise Refused('UNRECOGNIZED_LEGACY_MANIFEST')
    paths, files = {}, []
    expected = {
        'archives/' + label + '/' + ('previous-f7bf7a8-image.tar.gz'
                                    if label == LEGACY[-1] else 'production-image.tar.gz') for label in LEGACY
    }
    if {r.get('localRelativePath') for r in entries} != expected:
        raise Refused('LEGACY_PATH_ALLOWLIST_MISMATCH')
    for row in entries:
        name = row['localRelativePath']
        path = safe_file(root / name, root)
        if not HEX.fullmatch(row.get('sha256', '')) or path.stat().st_size != row.get('sizeBytes') or file_hash(path) != row['sha256']:
            raise Refused('LEGACY_CHECKSUM_MISMATCH')
        files.append({'name': name, 'size': row['sizeBytes'], 'sha256': row['sha256']})
        paths[name] = path
    # Only explicit public recovery resources, never arbitrary directory uploads.
    for name in ('MANIFEST.json', 'SHA256SUMS.txt', 'RESTORE_RU.md', 'VERIFY_ARCHIVES.py'):
        path = safe_file(root / name, root)
        files.append({'name': name, 'size': path.stat().st_size, 'sha256': file_hash(path)})
        paths[name] = path
    return {'schemaVersion': 1, 'kind': 'legacy', 'id': 'legacy-20261203',
            'files': sorted(files, key=lambda x: x['name'])}, paths


def atomic_json(path, value):
    path = Path(path)
    for parent in (path, *path.parents):
        if parent.is_symlink() or (hasattr(parent, 'is_junction') and parent.is_junction()):
            raise Refused('LINKED_STATE')
    if path.exists():
        safe_file(path)
    # Unique exclusive temporary: interrupted small files are ignored on restart,
    # never truncated, followed or mistaken for a committed receipt/manifest.
    descriptor, temporary = tempfile.mkstemp(prefix='.offsite-state-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(canonical(value))
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        if os.name != 'nt':
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
