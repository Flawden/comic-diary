"""Linux root in a disposable, network-disabled container; all Docker calls fake."""
import contextlib
import copy
import fcntl
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('approval', Path(__file__).with_name('approve_stage.py'))
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)
OLD = '0' * 40
NEW = 'a' * 40
PIN = 'sha256:' + 'b' * 64
OLD_PIN = 'sha256:' + '1' * 64
ARGS = [NEW, PIN]


def image():
    return {'Id': PIN, 'Os': 'linux', 'Architecture': 'amd64',
            'RepoDigests': [a.REPOSITORY + '@' + PIN],
            'Config': {'Labels': {'org.opencontainers.image.revision': NEW,
                                  'org.opencontainers.image.source': a.SOURCE},
                       'Env': ['COMIC_DIARY_BUILD_SHA=' + NEW]}}


class FakeDocker:
    def __init__(self):
        self.calls = []
        self.metadata = image()
        self.fail_pull = False

    def __call__(self, args):
        self.calls.append(args)
        if args == ['image', 'pull', a.REPOSITORY + '@' + PIN]:
            if self.fail_pull:
                raise a.ApprovalError('DOCKER_COMMAND_FAILED')
            return b'fake pull complete'
        if args[:2] == ['image', 'inspect'] and args[2] in [PIN, a.REPOSITORY + '@' + PIN]:
            return json.dumps([self.metadata]).encode()
        raise AssertionError('Unexpected Docker operation')


@unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0, 'isolated Linux root required')
class ApprovalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'staging'
        self.root.mkdir(mode=0o700)
        self.approved = self.root / 'approved.json'
        self.release = self.root / 'release.json'
        self.original = b'{"sha":"' + OLD.encode() + b'","digest":"' + OLD_PIN.encode() + b'","schemaMigrationsAllowed":false}\n'
        self.write(self.approved, self.original)
        self.write(self.release, json.dumps({'sha': OLD, 'digest': OLD_PIN}).encode())
        self.write(self.root / 'G3_OWNED', b'staging-preparation-v1\n')
        self.fake = FakeDocker()

    def write(self, path, raw):
        path.write_bytes(raw)
        path.chmod(0o600)

    def snapshot(self):
        s = self.approved.lstat()
        return (self.approved.read_bytes(), s.st_ino, s.st_uid, s.st_gid, s.st_mode, s.st_size, s.st_mtime_ns, s.st_ctime_ns)

    def approve(self, argv=None, checkpoint=lambda _: None, run=None):
        return a._approve_at(ARGS if argv is None else argv, self.root, run or self.fake, checkpoint)

    def unchanged_failure(self, action, error=Exception):
        before = self.snapshot()
        with self.assertRaises(error):
            action()
        self.assertEqual(self.snapshot(), before)

    def test_positive_without_migration_preserves_exact_backup_and_metadata(self):
        self.approved.chmod(0o400)
        os.chown(self.approved, 0, 123)
        old = self.approved.stat()
        result = self.approve()
        self.assertEqual(result['status'], 'COMMITTED')
        self.assertEqual(json.loads(self.approved.read_bytes()), {'sha': NEW, 'digest': PIN, 'schemaMigrationsAllowed': False})
        for path in [self.approved, self.root / 'approval-backups' / result['backup']]:
            self.assertEqual((path.stat().st_uid, path.stat().st_gid, stat.S_IMODE(path.stat().st_mode)), (old.st_uid, old.st_gid, 0o400))
        self.assertEqual((self.root / 'approval-backups' / result['backup']).read_bytes(), self.original)
        self.assertEqual(result['previousSHA256'], hashlib.sha256(self.original).hexdigest())
        self.assertEqual(len(self.fake.calls), 3)

    def test_positive_migrate_binds_live_release_not_previous_approval(self):
        changed = {'sha': 'c' * 40, 'digest': 'sha256:' + 'd' * 64, 'schemaMigrationsAllowed': False}
        self.write(self.approved, json.dumps(changed).encode())
        self.approve(ARGS + ['migrate'])
        self.assertEqual(json.loads(self.approved.read_bytes())['schemaUpgradeFrom'], OLD)
        self.assertIs(json.loads(self.approved.read_bytes())['schemaMigrationsAllowed'], True)

    def test_every_invalid_argument_prevents_docker_and_writes(self):
        for args in [[], [NEW], ARGS + [''], ARGS + ['MIGRATE'], ARGS + ['oops'],
                     ARGS + ['migrate', 'extra'], ['A' * 40, PIN], [NEW, PIN + '\n'],
                     [NEW, 'latest'], ['../x', PIN], ['--root', str(self.root)]]:
            with self.subTest(args=args):
                self.unchanged_failure(lambda: self.approve(args), a.ApprovalError)
        self.assertEqual(self.fake.calls, [])

    def test_non_root_and_wrong_scope_are_rejected(self):
        with patch.object(a.os, 'geteuid', return_value=1000):
            self.unchanged_failure(self.approve, a.ApprovalError)
        self.write(self.root / 'G3_OWNED', b'production\n')
        self.unchanged_failure(self.approve, a.ApprovalError)
        self.assertEqual(self.fake.calls, [])

    def test_bad_release_shapes_and_duplicate_keys_preserve_approval(self):
        for raw in [b'broken', b'[]', b'{}', b'{}' * 9000,
                    b'{"sha":"x","sha":"y","digest":"z"}',
                    json.dumps({'sha': OLD, 'digest': OLD_PIN, 'unknown': 1}).encode()]:
            with self.subTest(raw=raw[:80]):
                self.write(self.release, raw)
                self.unchanged_failure(self.approve)
        self.assertEqual(self.fake.calls, [])

    def test_unsafe_approval_modes_and_duplicate_approval_keys(self):
        self.approved.chmod(0o644)
        self.unchanged_failure(self.approve)
        self.write(self.approved, b'{"sha":"x","sha":"y"}')
        self.unchanged_failure(self.approve)
        self.assertEqual(self.fake.calls, [])

    def test_missing_release_does_not_change_approval(self):
        self.release.unlink()
        self.unchanged_failure(self.approve)

    def test_scope_and_record_symlinks_are_rejected(self):
        outside = self.root / 'outside.json'
        self.release.rename(outside)
        self.release.symlink_to(outside)
        self.unchanged_failure(self.approve)
        self.assertEqual(json.loads(outside.read_bytes())['sha'], OLD)
        link = self.root.parent / 'alias'
        link.symlink_to(self.root, target_is_directory=True)
        self.unchanged_failure(lambda: a._approve_at(ARGS, link, self.fake))

    def test_approval_symlink_and_hardlink_rejected_without_target_mutation(self):
        target = self.root / 'original'
        self.approved.rename(target)
        self.approved.symlink_to(target)
        with self.assertRaises(OSError):
            self.approve()
        self.assertEqual(target.read_bytes(), self.original)
        self.approved.unlink()
        os.link(target, self.approved)
        self.unchanged_failure(self.approve)

    def test_pull_failure_never_changes_existing_approval(self):
        self.fake.fail_pull = True
        self.unchanged_failure(self.approve)
        self.assertFalse((self.root / 'approval-backups').exists())

    def test_image_provenance_negative_matrix(self):
        variants = []
        for key, value in [('Id', OLD_PIN), ('Os', 'windows'), ('Architecture', 'arm64'), ('RepoDigests', [])]:
            v = image(); v[key] = value; variants.append(v)
        for key, value in [('org.opencontainers.image.revision', OLD), ('org.opencontainers.image.source', 'https://other.invalid/repo')]:
            v = image(); v['Config']['Labels'][key] = value; variants.append(v)
        for env in [[], ['COMIC_DIARY_BUILD_SHA=' + OLD], ['COMIC_DIARY_BUILD_SHA=' + NEW] * 2]:
            v = image(); v['Config']['Env'] = env; variants.append(v)
        for v in variants:
            with self.subTest(metadata=v):
                self.fake.metadata = v
                self.unchanged_failure(self.approve, a.ApprovalError)
        self.assertFalse((self.root / 'approval-backups').exists())

    def test_malformed_inspect_never_changes_approval(self):
        for raw in [b'{}', b'[]', b'broken', b' ' * (2 * 1024**2 + 1)]:
            def run(args):
                return b'' if args[1] == 'pull' else raw
            self.unchanged_failure(lambda: self.approve(run=run), a.ApprovalError)

    def test_all_precommit_checkpoints_preserve_bytes_inode_owner_mode_times(self):
        checkpoints = ['locked', 'validated', 'pulled', 'image_verified', 'candidate_created',
                       'candidate_written', 'candidate_metadata', 'candidate_synced', 'candidate_verified',
                       'backup_created', 'backup_written', 'backup_metadata', 'backup_synced',
                       'backup_verified', 'backup_durable', 'before_commit']
        for stage in checkpoints:
            def fail(name):
                if name == stage:
                    raise OSError('synthetic fault')
            with self.subTest(stage=stage):
                self.unchanged_failure(lambda: self.approve(checkpoint=fail), OSError)

    def test_rename_write_metadata_and_fsync_faults_preserve_approval(self):
        for name in ['replace', 'write', 'fchown', 'fchmod', 'fsync', 'link']:
            with self.subTest(operation=name), patch.object(a.os, name, side_effect=OSError('synthetic fault')):
                self.unchanged_failure(self.approve, OSError)

    def test_short_write_is_handled_and_zero_write_fails_closed(self):
        real = os.write
        with patch.object(a.os, 'write', side_effect=lambda fd, data: real(fd, data[:7])):
            self.approve()
        with patch.object(a.os, 'write', return_value=0):
            self.unchanged_failure(self.approve, a.ApprovalError)

    def test_existing_temporary_and_backup_names_are_never_removed_or_overwritten(self):
        token = '0' * 32
        unrelated = self.root / ('.approval-' + token + '.tmp')
        self.write(unrelated, b'keep')
        with patch.object(a.uuid, 'uuid4', return_value=types.SimpleNamespace(hex=token)):
            self.unchanged_failure(self.approve, FileExistsError)
        self.assertEqual(unrelated.read_bytes(), b'keep')
        unrelated.unlink()
        backup_dir = self.root / 'approval-backups'; backup_dir.mkdir(mode=0o700)
        existing = backup_dir / ('approval-' + token + '.json'); self.write(existing, b'keep backup')
        with patch.object(a.uuid, 'uuid4', return_value=types.SimpleNamespace(hex=token)):
            self.unchanged_failure(self.approve, FileExistsError)
        self.assertEqual(existing.read_bytes(), b'keep backup')

    def test_backup_directory_symlink_is_rejected(self):
        external = self.root.parent / 'external'; external.mkdir(mode=0o700)
        (self.root / 'approval-backups').symlink_to(external, target_is_directory=True)
        self.unchanged_failure(self.approve, a.ApprovalError)
        self.assertEqual(list(external.iterdir()), [])

    def test_release_and_approval_drift_before_commit_are_detected(self):
        for filename in ['release.json', 'approved.json']:
            def mutate(phase):
                if phase == 'image_verified':
                    self.write(self.root / filename, b'operator changed file')
            # External writer mutation must be preserved, never overwritten by the helper.
            with self.subTest(filename=filename), self.assertRaises(a.ApprovalError):
                self.approve(checkpoint=mutate)
            self.assertEqual((self.root / filename).read_bytes(), b'operator changed file')
            self.write(self.approved, self.original)
            self.write(self.release, json.dumps({'sha': OLD, 'digest': OLD_PIN}).encode())

    def test_concurrent_operator_is_busy_until_first_commit(self):
        entered, release = threading.Event(), threading.Event()
        outcomes = []
        def hold(phase):
            if phase == 'locked':
                entered.set()
                if not release.wait(5):
                    raise RuntimeError('test timeout')
        def first():
            try:
                outcomes.append(self.approve(checkpoint=hold))
            except BaseException as e:
                outcomes.append(e)
        worker = threading.Thread(target=first); worker.start()
        try:
            self.assertTrue(entered.wait(5))
            self.unchanged_failure(self.approve, a.ApprovalError)
            self.assertEqual(self.fake.calls, [])
        finally:
            release.set(); worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(outcomes[0]['status'], 'COMMITTED')

    def test_migration_from_same_sha_is_refused(self):
        self.write(self.release, json.dumps({'sha': NEW, 'digest': PIN}).encode())
        self.unchanged_failure(lambda: self.approve(ARGS + ['migrate']), a.ApprovalError)
        self.assertEqual(self.fake.calls, [])

    def test_default_docker_uses_only_fixed_local_socket_and_sanitizes_failures(self):
        with patch.object(a.subprocess, 'run', return_value=types.SimpleNamespace(returncode=1, stdout=b'', stderr=b'fake-secret')) as run:
            with self.assertRaisesRegex(a.ApprovalError, 'DOCKER_COMMAND_FAILED'):
                a.docker(['image', 'pull', a.REPOSITORY + '@' + PIN])
            args, kw = run.call_args
            self.assertEqual(args[0][:3], ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock'])
            self.assertNotIn('shell', kw)
            self.assertEqual(kw['env']['DOCKER_CONFIG'], '/root/.docker')

    def test_cli_status_never_turns_commit_into_a_postcommit_io_error(self):
        actual = a._approve_at
        with patch.object(a, '_approve_at', side_effect=lambda argv: actual(argv, self.root, self.fake)):
            self.assertEqual(a.main(ARGS), 0)
        before = self.snapshot()
        with contextlib.redirect_stderr(io.StringIO()) as output:
            self.assertEqual(a.main(['bad']), 1)
        self.assertEqual(self.snapshot(), before)
        self.assertIn('APPROVAL_NOT_COMMITTED_ARGUMENT_COUNT', output.getvalue())

    def test_fake_docker_executable_positive_flow(self):
        fake = self.root / 'fake-docker'
        metadata = self.root / 'image.json'; metadata.write_text(json.dumps([image()]))
        log = self.root / 'docker-calls.jsonl'
        fake.write_text('#!' + sys.executable + '\nimport sys,json\nfrom pathlib import Path\nargs=sys.argv[1:]\nwith Path('+repr(str(log))+').open("a") as f:f.write(json.dumps(args)+"\\n")\nif args[:2]==["image","pull"]:sys.exit(0)\nif args[:2]==["image","inspect"]:sys.stdout.write(Path('+repr(str(metadata))+').read_text());sys.exit(0)\nsys.exit(42)\n')
        fake.chmod(0o700)
        def runner(args):
            result = subprocess.run([str(fake), *args], capture_output=True, timeout=5, check=True)
            return result.stdout
        self.approve(run=runner)
        calls = [json.loads(v) for v in log.read_text().splitlines()]
        self.assertEqual(calls, [['image', 'pull', a.REPOSITORY + '@' + PIN],
                                 ['image', 'inspect', a.REPOSITORY + '@' + PIN],
                                 ['image', 'inspect', PIN]])


if __name__ == '__main__':
    unittest.main()
