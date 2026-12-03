import datetime as dt
import json
import os
from pathlib import Path
import tempfile
import unittest
from retention_registry import begin, read_record, inventory, finish, alive
from retention_policy import UnsafeFacts

NOW = dt.datetime(2026, 12, 2, tzinfo=dt.timezone.utc)


@unittest.skipUnless(Path('/proc/self/stat').exists(), 'Linux process identities')
class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.registry, self.scratch = root / 'registry', root / 'scratch'
        self.registry.mkdir(mode=0o700)
        self.scratch.mkdir(mode=0o700)

    def tearDown(self):
        self.temp.cleanup()

    def start(self):
        return begin(os.getpid(), NOW, self.registry, self.scratch)

    def test_registered_operation_has_owner_ttl_and_immutable_marker(self):
        record = self.start()
        self.assertTrue(alive(record['owner']))
        self.assertEqual(read_record(record['id'], self.registry), record)
        self.assertEqual(record['state'], 'RUNNING')
        self.assertEqual(json.loads((Path(record['scratch']) / '.managed.json').read_text())['id'], record['id'])

    def test_interruption_observation_is_read_only_and_pid_reuse_not_live(self):
        record = self.start()
        path = self.registry / (record['id'] + '.json')
        before = path.read_bytes()
        observed = inventory(NOW + dt.timedelta(days=8), self.registry, lambda _: False)
        self.assertEqual(observed[0]['state'], 'INTERRUPTED')
        self.assertTrue(observed[0]['expired'])
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse(alive({**record['owner'], 'startTicks': 'invalid'}))

    def test_failed_operation_retains_seven_days_and_no_fake_success(self):
        record = self.start()
        result = finish(record['id'], False, NOW, root=self.registry)
        self.assertEqual(result['state'], 'FAILED')
        self.assertEqual(result['expiresAt'], (NOW + dt.timedelta(days=7)).isoformat())
        with self.assertRaises(UnsafeFacts):
            finish(record['id'], True, NOW, root=self.registry)

    def test_unmanaged_and_linked_registry_cannot_be_adopted(self):
        with self.assertRaises(UnsafeFacts):
            read_record('../../backup', self.registry)
        self.registry.chmod(0o777)
        with self.assertRaises(UnsafeFacts):
            self.start()

    def test_generic_checkout_is_tracked_with_review_ttl_without_automatic_adoption(self):
        from retention_registry import resource
        record = begin(os.getpid(), NOW, self.registry, self.scratch, purpose='checkout')
        resource(record['id'], 'checkout', '/tmp/owned-disposable-checkout', self.registry)
        result = finish(record['id'], True, NOW, root=self.registry)
        self.assertEqual(result['expiresAt'], (NOW + dt.timedelta(days=1)).isoformat())
        self.assertEqual(result['resources'][0]['kind'], 'checkout')
        self.assertIn('report-only', result['cleanupMethod'])
