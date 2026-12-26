"""Real flock/rename interleavings; no Docker, database, network or live paths."""
import contextlib
import fcntl
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import manager

spec = importlib.util.spec_from_file_location('approval_fixtures', Path(__file__).parents[1] / 'staging-approval/test_approve_stage.py')
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)


@unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0, 'isolated Linux root required')
class ApprovalLockTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root/'bin').mkdir()
        self.old = {'sha': f.OLD, 'digest': f.OLD_PIN, 'schemaMigrationsAllowed': False}
        for name, value in [('approved.json',json.dumps(self.old)), ('release.json',json.dumps({'sha': f.OLD, 'digest': f.OLD_PIN})), ('G3_OWNED','staging-preparation-v1\n'), ('compose.yml',''), ('stage.env','')]:
            (self.root/name).write_text(value)
            (self.root/name).chmod(0o600)
        self.fake = f.FakeDocker()

    def approve(self):
        return f.a._approve_at(f.ARGS, root=self.root, run=self.fake)

    def main(self, args):
        with patch.object(manager, 'ROOT', self.root), patch.object(sys, 'argv', ['manager.py', *args]), contextlib.redirect_stdout(io.StringIO()):
            manager.main()

    def replacement_before_lock(self):
        real = fcntl.flock
        replaced = False
        def acquire(fd, flags):
            nonlocal replaced
            if not replaced:
                replaced = True
                self.approve()
            return real(fd, flags)
        return acquire

    def test_probe_uses_approval_committed_between_validation_and_flock(self):
        with patch.object(fcntl, 'flock', side_effect=self.replacement_before_lock()), patch.object(manager, 'probe', return_value={}) as probe:
            self.main(['probe'])
        self.assertEqual(probe.call_args.args[0]['sha'], f.NEW)
        self.assertEqual(len(self.fake.calls), 3)

    def test_revoked_old_deploy_request_cannot_use_cached_approval(self):
        with patch.object(fcntl, 'flock', side_effect=self.replacement_before_lock()), patch.object(manager, 'run', side_effect=AssertionError('No deployment operation allowed')):
            with self.assertRaisesRegex(manager.WaitingForStage, 'EXACT_OPERATOR_APPROVAL_PENDING'):
                self.main(['deploy', f.OLD, f.OLD_PIN])
        self.assertEqual(json.loads((self.root/'release.json').read_text())['sha'], f.OLD)

    def test_probe_identity_is_checked_against_new_approval_under_lock(self):
        with patch.object(fcntl, 'flock', side_effect=self.replacement_before_lock()), patch.object(manager, 'probe') as probe:
            with self.assertRaisesRegex(ValueError, 'PROBE_IDENTITY_MISMATCH'):
                self.main(['probe', f.OLD])
            probe.assert_not_called()

    def test_manager_holds_same_lock_through_probe_and_blocks_helper(self):
        raw = (self.root/'approved.json').read_bytes()
        def probe(approved):
            with self.assertRaisesRegex(f.a.ApprovalError, 'OPERATION_LOCK_BUSY'):
                self.approve()
            self.assertEqual((self.root/'approved.json').read_bytes(), raw)
            return {}
        with patch.object(manager, 'probe', side_effect=probe):
            self.main(['probe'])
        self.approve()  # Lock released after manager returns.

    def test_busy_manager_never_reads_or_executes_approval(self):
        with (self.root/'operation.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with patch.object(manager, 'state') as state, patch.object(manager, 'probe') as probe:
                with self.assertRaisesRegex(manager.WaitingForStage, 'OPERATION_LOCK_BUSY'):
                    self.main(['probe'])
                state.assert_not_called()
                probe.assert_not_called()

    def test_lock_released_when_state_rejects_bad_json(self):
        (self.root/'approved.json').write_text('{')
        with self.assertRaises(json.JSONDecodeError):
            self.main(['probe'])
        with (self.root/'operation.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)


if __name__ == '__main__':
    unittest.main()
