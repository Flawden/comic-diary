import contextlib
import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import guard
import retention_service as service
from retention_policy import UnsafeFacts
from retention_runtime import LeaseUnavailable
from test_retention_policy import image, receipt, SCHEMA, NOW


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.config = {'managedBy': guard.MANAGED, 'autoPruneEnabled': False, 'pins': []}
        self.config_path = self.root / 'config.json'
        self.config_path.write_text(json.dumps(self.config))
        self.images = [image(n) for n in range(1, 5)]
        self.facts = {'images': self.images, 'containers': [], 'current': {'production': self.images[-1]['id']}}
        self.usage = {'free': 10 * 1024**3, 'used': 20 * 1024**3, 'total': 30 * 1024**3, 'percent': 66.7}
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        for target, value in ((service, 'STATE'), (guard, 'STATE')):
            stack.enter_context(patch.object(target, value, self.root))
        stack.enter_context(patch.object(guard, 'CONFIG', self.config_path))
        stack.enter_context(patch.object(guard, 'read_secure', side_effect=lambda p: json.loads(p.read_text())))
        stack.enter_context(patch.object(service, 'collect', return_value=self.facts))
        self.schema = stack.enter_context(patch.object(service, 'schema', return_value=SCHEMA))
        self.api = stack.enter_context(patch.object(service, 'PublicGitHub'))
        self.api.return_value.history.return_value = {'receipts': {'production': [receipt(n) for n in range(1, 5)]}, 'cache': {}, 'legacyUnconfirmed': []}
        stack.enter_context(patch.object(service, 'Leases', side_effect=lambda: contextlib.nullcontext()))
        stack.enter_context(patch.object(service, 'operations', return_value=[]))
        stack.enter_context(patch.object(service, 'directory_bytes', return_value=0))
        # Executor has its own global lease factory.
        stack.enter_context(patch('retention_runtime.Leases', side_effect=lambda: contextlib.nullcontext()))

    def tearDown(self):
        self.temp.cleanup()

    def audit(self, **args):
        return service.audit(self.config, lambda: self.usage, scopes=['production'], clock=NOW, **args)

    def test_preview_has_real_policy_and_changes_no_file(self):
        before = {p.name: p.read_bytes() for p in self.root.iterdir()}
        result = self.audit()
        self.assertEqual(result['status'], 'AUDIT')
        self.assertEqual(result['plan']['candidateUniqueImages'], 1)
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.root.iterdir()})
        self.assertEqual(result['metrics']['offHostBackup']['status'], 'UNKNOWN')

    def test_missing_locks_keep_non_atomic_preview_without_execution(self):
        with patch('retention_runtime.Leases', side_effect=LeaseUnavailable('MISSING_LOCK')):
            result = self.audit()
        self.assertEqual(result['status'], 'BLOCKED')
        self.assertTrue(result['previewNotAtomic'])
        self.assertEqual(result['removedReferences'], [])

    def test_failed_public_refresh_cannot_use_cache_to_authorize_deletion(self):
        self.api.return_value.history.side_effect = RuntimeError('transport')
        result = self.audit()
        self.assertEqual(result['plan']['candidateUniqueImages'], 0)
        self.assertIn('production', result['plan']['blocked'])

    def test_live_schema_failure_is_not_substituted_by_checkout_schema(self):
        self.schema.side_effect = RuntimeError('db unavailable')
        result = self.audit()
        self.assertEqual(result['plan']['candidateUniqueImages'], 0)
        self.assertIn('PRODUCTION_LIVE_SCHEMA_UNCONFIRMED', result['warnings'])

    def test_manual_mode_does_not_inherit_v1_auto_prune_consent(self):
        self.config['autoPruneEnabled'] = True
        result = self.audit(dry_run=False, manual=True)
        self.assertEqual(result['status'], 'DISABLED')

    def test_missing_history_does_not_fabricate_24h_or_7d_delta(self):
        self.assertEqual(service.deltas([], NOW, 100), {'24h': None, '7d': None})
        history = [{'at': (NOW - dt.timedelta(days=1, minutes=10)).isoformat(), 'free': 250}]
        self.assertEqual(service.deltas(history, NOW, 100)['24h'], -150)
        self.assertIsNone(service.deltas(history, NOW + dt.timedelta(days=1), 100)['24h'])

    def test_stage_only_operation_cannot_clean_production_restore_artifacts(self):
        record = {'id': '12345678-1234-4234-8234-123456789abc', 'purpose': 'full-restore', 'state': 'SUCCEEDED', 'expired': True}
        with patch.object(service, 'operations', return_value=[record]), patch.object(service, 'clean_media_copies') as cleaner:
            value = service.audit(self.config, lambda: self.usage, scopes=['staging'], clock=NOW)
        cleaner.assert_not_called()
        self.assertEqual(value['artifacts'][0]['reason'], 'OUTSIDE_SELECTED_SCOPE')

    def test_notification_failure_never_acknowledges_delivery(self):
        with patch.object(guard, 'disk', return_value=self.usage), patch.object(service, 'audit', side_effect=RuntimeError('inventory')), \
             patch.object(guard, 'telegram_send', side_effect=RuntimeError('synthetic token-bearing URL suppressed')), \
             patch('sys.argv', ['guard.py', '--run']):
            with self.assertRaises(RuntimeError):
                guard.main()
        self.assertFalse((self.root / 'state.json').exists())
        self.assertNotIn('token-bearing', (self.root / 'last-run.json').read_text())


class SchemaCommandTests(unittest.TestCase):
    def test_project_identity_is_explicit_and_no_container_secret_is_printed(self):
        import types
        with patch.object(service.subprocess, 'run', return_value=types.SimpleNamespace(returncode=0, stdout='a' * 64)) as run:
            self.assertEqual(service.schema('staging'), 'a' * 64)
        command = run.call_args.args[0]
        self.assertEqual(command[command.index('--project-name') + 1], 'comic-diary-stage')
        self.assertNotIn('inspect', command)
        self.assertIn('BEGIN READ ONLY', command[-1])
