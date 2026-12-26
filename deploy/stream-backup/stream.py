"""Write a ZIP64 generation to stdout; never spool payloads on the VPS."""
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path, PurePosixPath
import stat
import subprocess
import sys
import time
import zipfile

TOOLS = '/opt/dracoteka-backup/tools'
sys.path.insert(0, TOOLS)
BLOCK = 1024 * 1024
MEDIA = {'production': 'dracoteka-production_media', 'staging': 'dracoteka-staging_stage_media'}
APP = {'production': 'sha256:59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c',
       'staging': 'sha256:f57583fa2f97a97e97c939dd13785de4bb20533d5a557df30a5ec7da20c1a046'}
PG = 'sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73'

STAGING_RELEASE = Path('/opt/dracoteka-staging/release.json')


def app_image(kind):
    if kind == 'production':
        return APP[kind]
    need(kind == 'staging', 'FIXED_STREAM_KIND_REQUIRED')
    need(not STAGING_RELEASE.is_symlink(), 'STAGING_RELEASE_FILE_REQUIRED')
    with STAGING_RELEASE.open('rb') as source:
        raw = source.read(4097)
    need(len(raw) <= 4096, 'STAGING_RELEASE_SIZE_LIMIT')
    record = json.loads(raw)
    need(isinstance(record, dict) and isinstance(record.get('sha'), str)
         and re.fullmatch(r'[a-f0-9]{40}', record['sha']) is not None
         and isinstance(record.get('digest'), str)
         and re.fullmatch(r'sha256:[a-f0-9]{64}', record['digest']) is not None,
         'STAGING_RELEASE_IDENTITY_REQUIRED')
    return record['digest']


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def identity(kind):
    from restic_worker import private_file
    need(kind in MEDIA and os.geteuid() == 0, 'EXPLICIT_ROOT_KIND_REQUIRED')
    project = 'dracoteka-' + kind
    if kind == 'production':
        sys.path.insert(0, '/opt/dracoteka-production/bin')
        from backup_adapter import authority, inspect_source
        compose, _ = authority(False)
        ids = [inspect_source(service, compose)[0] for service in ('db', 'app')]
    else:
        marker = json.loads(private_file('/etc/dracoteka-backup/STAGING_BACKUP_SOURCE_APPROVED.json').read_text())
        need(marker.get('approved') is True and marker.get('kind') == kind and
             marker.get('hostMachineId') == Path('/etc/machine-id').read_text().strip(), 'STAGING_AUTHORITY_REQUIRED')
        from producer import staging_container, load_v1
        compose = Path('/opt/dracoteka-staging/compose.yml')
        probe = load_v1(Path(TOOLS) / 'v1_backup.py').Backup(compose=compose)
        ids = [staging_container(probe, service, compose) for service in ('db', 'app')]
    db, app = json.loads(subprocess.check_output(['docker', 'inspect', *ids], timeout=30))
    for service, info, pin in [('db', db, PG), ('app', app, app_image(kind))]:
        labels = info['Config']['Labels']
        need(info['State']['Running'] and info['Image'] == pin and labels.get('com.docker.compose.project') == project
             and labels.get('com.docker.compose.service') == service, 'SOURCE_DRIFT')
    mounts = [m for m in app['Mounts'] if m['Destination'] == '/app/data/media']
    root = Path('/var/lib/docker/volumes') / MEDIA[kind] / '_data'
    need(len(mounts) == 1 and mounts[0]['Name'] == MEDIA[kind] and mounts[0]['Type'] == 'volume'
         and Path(mounts[0]['Source']) == root and root.resolve() == root and root.is_dir(), 'FIXED_MEDIA_VOLUME_REQUIRED')
    return db['Id'], app['Id'], root


def pin(s):
    return s.st_dev, s.st_ino, s.st_mode, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def safe_name(name):
    p = PurePosixPath(name)
    need(not p.is_absolute() and p.as_posix() == name and '\\' not in name and ':' not in name
         and not {'..', '.'}.intersection(p.parts) and len(name) <= 1024, 'UNSAFE_MEDIA_NAME')


def inventory(root):
    result = {}
    def failed(error):
        raise error
    for directory, dirs, files, fd in os.fwalk(root, follow_symlinks=False, onerror=failed):
        parent = Path(directory).relative_to(root)
        result[parent.as_posix()] = pin(os.fstat(fd))
        for name in dirs + files:
            path = (parent / name).as_posix()
            safe_name(path)
            s = os.stat(name, dir_fd=fd, follow_symlinks=False)
            need(stat.S_ISDIR(s.st_mode) if name in dirs else stat.S_ISREG(s.st_mode), 'MEDIA_LINK_OR_SPECIAL_FILE')
            result[path] = pin(s)
        need(len(result) <= 100000, 'MEDIA_ENTRY_BUDGET')
    return result


def open_media(root_fd, relative):
    parts = PurePosixPath(relative).parts
    fd = os.dup(root_fd)
    try:
        for part in parts[:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        return os.fdopen(os.open(parts[-1], os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=fd), 'rb')
    finally:
        os.close(fd)


def copy_member(archive, name, reader, meter):
    digest, size = hashlib.sha256(), 0
    with archive.open(name, 'w', force_zip64=True) as dst:
        while chunk := reader.read(BLOCK):
            dst.write(chunk)
            digest.update(chunk)
            size += len(chunk)
            meter(len(chunk))
    return {'size': size, 'sha256': digest.hexdigest()}


class DigestOutput:
    def __init__(self, sink):
        self.sink, self.sha, self.size = sink, hashlib.sha256(), 0

    def write(self, data):
        n = self.sink.write(data)
        need(n == len(data), 'SHORT_OUTPUT_WRITE')
        self.sha.update(data)
        self.size += n
        return n

    def flush(self):
        self.sink.flush()


def stream(kind, limit=0, receipt=None):
    started = dt.datetime.now(dt.timezone.utc).isoformat()
    channel = 'pc' if limit else 'cloud'
    need(kind in MEDIA and os.geteuid() == 0, 'EXPLICIT_ROOT_KIND_REQUIRED')
    directory=Path('/run/dracoteka-stream-locks')
    directory.mkdir(mode=0o700,exist_ok=True)
    info=directory.lstat()
    need(stat.S_ISDIR(info.st_mode) and info.st_uid==0 and not info.st_mode & 0o077,'PRIVATE_LOCK_DIRECTORY_REQUIRED')
    descriptor=os.open(directory/(kind+'-'+channel+'.lock'),os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600)
    with os.fdopen(descriptor,'r+b') as lock:
        info=os.fstat(lock.fileno())
        need(stat.S_ISREG(info.st_mode) and info.st_uid==0 and not info.st_mode & 0o077,'PRIVATE_STREAM_LOCK_REQUIRED')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        db, app, root = identity(kind)
        before = inventory(root)
        files = {}
        start, total = time.monotonic(), 0

        def meter(n):
            nonlocal total
            total += n
            if limit:
                time.sleep(max(0, total / limit - (time.monotonic() - start)))

        sink = DigestOutput(sys.stdout.buffer)
        with zipfile.ZipFile(sink, 'w', compression=zipfile.ZIP_STORED) as out:
            cmd = ['docker', 'exec', db, 'sh', '-eu', '-c',
                   'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z0 --no-owner --no-acl']
            with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as pg:
                try:
                    files['database.dump'] = copy_member(out, 'database.dump', pg.stdout, meter)
                    need(pg.wait(timeout=60) == 0 and files['database.dump']['size'] > 0, 'PG_DUMP_FAILED')
                finally:
                    if pg.poll() is None:
                        pg.kill()
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                for name, old in sorted(before.items()):
                    if not stat.S_ISREG(old[2]):
                        continue
                    with open_media(fd, name) as src:
                        need(pin(os.fstat(src.fileno())) == old, 'MEDIA_CHANGED_BEFORE_READ')
                        entry = 'media/' + name
                        files[entry] = copy_member(out, entry, src, meter)
                        need(pin(os.fstat(src.fileno())) == old and files[entry]['size'] == old[3], 'MEDIA_CHANGED_DURING_READ')
            finally:
                os.close(fd)
            need(inventory(root) == before and identity(kind) == (db, app, root), 'SOURCE_CHANGED_DURING_CAPTURE')
            out.writestr('COMPLETE.json', json.dumps({'format': 'dracoteka-stream-v1', 'kind': kind,
                'startedAt': started, 'completedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
                'images': {'database': PG, 'application': app_image(kind)}, 'files': files}, sort_keys=True))
        sink.flush()
        if receipt:
            with receipt.open('x') as out:
                json.dump({'kind': kind, 'archiveBytes': sink.size, 'archiveSHA256': sink.sha.hexdigest(),
                           'mediaFiles': len(files) - 1, 'completedAt': dt.datetime.now(dt.timezone.utc).isoformat()}, out)


if __name__ == '__main__':
    try:
        need(len(sys.argv) in (2, 3), 'FIXED_STREAM_ARGUMENTS_REQUIRED')
        arg = sys.argv[2] if len(sys.argv) == 3 else 'stdout'
        receipt = None if arg in ('pc', 'stdout') else Path(arg)
        if receipt:
            need(receipt.parent.parent == Path('/run/dracoteka-stream-tmp') and receipt.parent.name.startswith('draco-stream-')
                 and receipt.name == 'source.json', 'FIXED_RESULT_PATH_REQUIRED')
        stream(sys.argv[1], 16 * 1024**2 if arg == 'pc' else 0, receipt)
    except Exception as e:
        # Never put diagnostics or credentials on the binary stdout.
        print('STREAM_STOP_' + (str(e) if isinstance(e, ValueError) and str(e).replace('_','').isalnum() else type(e).__name__), file=sys.stderr)
        sys.exit(1)
