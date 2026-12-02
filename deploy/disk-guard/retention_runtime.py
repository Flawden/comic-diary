"""Coordinated leases and conservative execution; never a prune fallback."""
import contextlib
import os
from pathlib import Path
import stat
import subprocess
try:
    import fcntl
except ImportError:  # Policy tests run on Windows; real execution requires Linux.
    fcntl = None

from retention_policy import UnsafeFacts, DIGEST, REPOSITORIES, repository

LOCKS = (
    '/opt/comic-diary/backups/automatic/.lock',
    '/opt/comic-diary-staging/operation.lock',
    '/run/lock/comic-diary-deploy.lock',
    '/run/lock/comic-diary-artifacts.lock',
)


class LeaseUnavailable(UnsafeFacts):
    pass


def safe_path(path):
    path = Path(path)
    if not path.is_absolute() or any(parent.is_symlink() for parent in (path, *path.parents)):
        raise LeaseUnavailable('LINKED_OR_RELATIVE_LOCK_PATH')
    return path


class Leases:
    """Acquire existing producer locks in one order, without creating any files.

    Deployment/rollback already hold their original locks. Backup holds its own
    lock. Restore/drill producers take a shared artifacts lease; this coordinator
    takes all four exclusively. Missing/unavailable locks mean NO deletion.
    """
    def __init__(self, paths=LOCKS, require_root=True):
        self.paths = sorted(set(map(str, paths)))
        self.require_root = require_root
        self.files = []

    def __enter__(self):
        if fcntl is None or not hasattr(os, 'O_NOFOLLOW'):
            raise LeaseUnavailable('LINUX_LOCKS_REQUIRED')
        try:
            for name in self.paths:
                path = safe_path(name)
                descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
                self.files.append(descriptor)
                info = os.fstat(descriptor)
                if (not stat.S_ISREG(info.st_mode) or info.st_mode & 0o022 or
                        (self.require_root and info.st_uid != 0)):
                    raise LeaseUnavailable('UNSAFE_LOCK_FILE')
                try:
                    fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    raise LeaseUnavailable('OPERATION_IN_PROGRESS') from None
            return self
        except Exception:
            self.__exit__(None, None, None)
            raise

    def __exit__(self, *args):
        for descriptor in reversed(self.files):
            os.close(descriptor)
        self.files.clear()


def remove_reference(ref):
    if repository(ref) not in REPOSITORIES.values():
        raise UnsafeFacts('FOREIGN_REMOVAL_REFUSED')
    # No force, no containers, no volumes and no broad pruning command.
    environment = {key: value for key, value in os.environ.items() if key not in (
        'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'DOCKER_CONFIG', 'DOCKER_API_VERSION')}
    result = subprocess.run(['docker', '--host', 'unix:///var/run/docker.sock', '--config',
        '/var/lib/comic-diary-disk-guard/docker-client', 'image', 'rm', ref],
        env=environment, capture_output=True, timeout=60, check=False)
    if result.returncode:
        raise UnsafeFacts('DOCKER_RMI_FAILED')


def execute(plan_factory, usage, before_threshold, destructive_enabled=False,
            manual=False, dry_run=True, remover=remove_reference, leases=None):
    """The caller's plan_factory must refresh Docker, pins, schema and current IDs.

    Public successful history can be held fixed while producer locks are held.
    Every actual rmi is preceded by a fresh complete local plan. Daemon refuses
    in-use deletion as a final independent safety check; errors stop the pass.
    """
    result = {'status': 'AUDIT', 'removedReferences': [], 'operations': [],
              'locks': list(LOCKS), 'destructiveEnabled': bool(destructive_enabled)}
    before = usage()
    result['before'] = before
    try:
        with leases if leases is not None else Leases():
            initial = plan_factory()
            result['plan'] = initial
            if dry_run:
                return result
            if not destructive_enabled:
                result.update(status='DISABLED', reason='SEPARATE_DESTRUCTIVE_APPROVAL_REQUIRED')
                return result
            if not manual and not before_threshold(before):
                result.update(status='BELOW_THRESHOLD')
                return result
            initial_rows = [r for r in initial['resources'] if r['action'] == 'DELETE']
            for candidate in initial_rows:
                identity = candidate['id']
                if not DIGEST.fullmatch(identity):
                    raise UnsafeFacts('INVALID_CANDIDATE_ID')
                original_refs = set(candidate['references'])
                # Deleting one alias may implicitly remove another. Never use
                # stale references as a reason to run a force or broad fallback.
                while True:
                    fresh = plan_factory()
                    rows = [r for r in fresh['resources'] if r['id'] == identity]
                    if not rows:
                        break
                    row = rows[0]
                    if row['action'] != 'DELETE' or not set(row['references']).issubset(original_refs):
                        raise UnsafeFacts('CANDIDATE_CHANGED_OR_BECAME_PROTECTED')
                    refs = row['references']
                    if not refs:
                        raise UnsafeFacts('UNIDENTIFIED_IMAGE')
                    ref = refs[0]
                    if ref in result['removedReferences']:
                        raise UnsafeFacts('DOCKER_REFERENCE_DID_NOT_DISAPPEAR')
                    remover(ref)
                    result['removedReferences'].append(ref)
                    result['operations'].append({'id': identity, 'reference': ref, 'result': 'REMOVED'})
            result['status'] = 'PASS'
    except Exception as error:
        result['status'] = 'PARTIAL' if result['removedReferences'] else 'BLOCKED'
        result['reason'] = str(error) if isinstance(error, UnsafeFacts) else type(error).__name__
    finally:
        try:
            after = usage()
            result['after'] = after
            result['freeSpaceDeltaBytes'] = after['free'] - before['free']
        except Exception as error:
            result['status'] = 'PARTIAL' if result['removedReferences'] else 'BLOCKED'
            result['measurementError'] = type(error).__name__
            result['freeSpaceDeltaBytes'] = None
        result['measurementNote'] = 'Measured filesystem delta; other host activity may also change free space.'
    return result
