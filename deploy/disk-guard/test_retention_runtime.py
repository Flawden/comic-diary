import contextlib
import copy
import os
from pathlib import Path
import tempfile
import unittest
from retention_runtime import Leases, LeaseUnavailable, execute, fcntl
from retention_policy import UnsafeFacts, REPOSITORIES

ID = 'sha256:' + 'a' * 64
REF = REPOSITORIES['staging'] + '@' + ID


class ExecutionTests(unittest.TestCase):
    def run_execution(self, **overrides):
        row = {'id': ID, 'action': 'DELETE', 'references': [REF]}
        self.rows = [row]
        self.removed = []
        def remove(ref):
            self.removed.append(ref)
            self.rows = []
        values = dict(plan_factory=lambda: {'resources': copy.deepcopy(self.rows)},
                      usage=lambda: {'free': 100}, before_threshold=lambda _: True,
                      destructive_enabled=True, dry_run=False, remover=remove,
                      leases=contextlib.nullcontext())
        values.update(overrides)
        return execute(**values)

    def test_dry_run_never_removes(self):
        result = self.run_execution(dry_run=True)
        self.assertEqual(self.removed, [])
        self.assertEqual(result['status'], 'AUDIT')

    def test_separate_gate_cannot_be_bypassed_by_manual_mode(self):
        result = self.run_execution(destructive_enabled=False, manual=True)
        self.assertEqual(self.removed, [])
        self.assertEqual(result['status'], 'DISABLED')

    def test_manual_bypasses_threshold_only(self):
        result = self.run_execution(before_threshold=lambda _: False, manual=True)
        self.assertEqual(self.removed, [REF])
        self.assertEqual(result['status'], 'PASS')

    def test_automatic_mode_respects_existing_threshold(self):
        result = self.run_execution(before_threshold=lambda _: False)
        self.assertEqual(self.removed, [])
        self.assertEqual(result['status'], 'BELOW_THRESHOLD')

    def test_new_container_or_pin_between_plan_and_execution_stops_removal(self):
        calls = []
        def plan():
            calls.append(1)
            return {'resources': [{'id': ID, 'action': 'DELETE' if len(calls) == 1 else 'KEEP', 'references': [REF]}]}
        result = self.run_execution(plan_factory=plan)
        self.assertEqual(self.removed, [])
        self.assertEqual(result['reason'], 'CANDIDATE_CHANGED_OR_BECAME_PROTECTED')

    def test_new_alias_cannot_be_deleted_under_old_plan(self):
        calls = []
        def plan():
            calls.append(1)
            refs = [REF] + ([REPOSITORIES['staging'] + ':future'] if len(calls) > 1 else [])
            return {'resources': [{'id': ID, 'action': 'DELETE', 'references': refs}]}
        result = self.run_execution(plan_factory=plan)
        self.assertEqual(self.removed, [])
        self.assertEqual(result['status'], 'BLOCKED')

    def test_docker_error_does_not_trigger_any_fallback(self):
        calls = []
        def fail(ref):
            calls.append(ref)
            raise UnsafeFacts('DOCKER_RMI_FAILED')
        result = self.run_execution(remover=fail)
        self.assertEqual(calls, [REF])
        self.assertEqual(result['status'], 'BLOCKED')

    def test_repeat_after_success_is_safe_and_measures_actual_delta(self):
        free = iter([100, 145])
        result = self.run_execution(usage=lambda: {'free': next(free)})
        self.assertEqual(result['freeSpaceDeltaBytes'], 45)
        repeated = execute(lambda: {'resources': []}, lambda: {'free': 145}, lambda _: True,
                           destructive_enabled=True, dry_run=False, remover=lambda _: self.fail(),
                           leases=contextlib.nullcontext())
        self.assertEqual(repeated['status'], 'PASS')
        self.assertEqual(repeated['removedReferences'], [])

    def test_docker_inventory_failure_blocks_before_any_removal(self):
        def fail(): raise UnsafeFacts('DOCKER_UNAVAILABLE')
        result = self.run_execution(plan_factory=fail)
        self.assertEqual(self.removed, [])
        self.assertEqual(result['status'], 'BLOCKED')


@unittest.skipUnless(fcntl is not None and hasattr(os, 'O_NOFOLLOW'), 'Linux lease integration runs in isolated container/CI')
class LinuxLeaseTests(unittest.TestCase):
    def test_deploy_or_rollback_lock_defers_cleanup_and_dry_run_does_not_create(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'operation.lock'
            with self.assertRaises(FileNotFoundError):
                with Leases([path], require_root=False): pass
            self.assertFalse(path.exists())
            path.write_text('')
            path.chmod(0o600)
            with path.open('r') as producer:
                fcntl.flock(producer, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaises(LeaseUnavailable):
                    with Leases([path], require_root=False): pass
            with Leases([path], require_root=False): pass

    def test_linked_lock_and_writable_untrusted_file_are_refused(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            target = root / 'target'
            target.write_text('')
            target.chmod(0o600)
            linked = root / 'linked'
            linked.symlink_to(target)
            with self.assertRaises(LeaseUnavailable):
                with Leases([linked], require_root=False): pass
            target.chmod(0o666)
            with self.assertRaises(LeaseUnavailable):
                with Leases([target], require_root=False): pass


if __name__ == '__main__':
    unittest.main()
