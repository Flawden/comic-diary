"""Dedicated no-secrets contract: actual notifications and persisted diagnostics."""
import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import guard
import retention_service
from retention_runtime import execute

SENTINELS = ('SECRET_TOKEN_9d2b', 'SECRET_PASSWORD_7f31', 'private-person@example.invalid')


class NoSecretsTests(unittest.TestCase):
    def assert_redacted(self, value):
        text = json.dumps(value, ensure_ascii=False)
        for secret in SENTINELS:
            self.assertNotIn(secret, text)

    def test_notification_stdout_and_saved_report_do_not_include_secret_exception(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config = root / 'config.json'
            config.write_text(json.dumps({'managedBy': guard.MANAGED, 'autoPruneEnabled': False}))
            config.chmod(0o600)
            sent, output = [], io.StringIO()
            with patch.object(guard, 'CONFIG', config), patch.object(guard, 'STATE', root), \
                 patch.object(guard, 'disk', return_value={'free': 4*1024**3, 'percent': 85}), \
                 patch.object(retention_service, 'audit', side_effect=RuntimeError(' '.join(SENTINELS))), \
                 patch.object(guard, 'telegram_send', side_effect=sent.append), \
                 patch('sys.argv', ['guard.py', '--run']), contextlib.redirect_stdout(output):
                self.assertEqual(guard.main(), 1)
            self.assertEqual(len(sent), 1)
            self.assertIn('INVENTORY_UNAVAILABLE', sent[0])
            self.assert_redacted(sent)
            self.assert_redacted(output.getvalue())
            for name in ('last-run.json', 'state.json'):
                self.assert_redacted(json.loads((root / name).read_text()))

    def test_executor_diagnostic_does_not_include_secret_transport_error(self):
        def fail():
            raise RuntimeError('https://provider.invalid/' + '/'.join(SENTINELS))
        result = execute(fail, lambda: {'free': 100}, lambda _: True,
                         dry_run=True, leases=contextlib.nullcontext())
        self.assertEqual(result['status'], 'BLOCKED')
        self.assertEqual(result['reason'], 'RuntimeError')
        self.assert_redacted(result)
