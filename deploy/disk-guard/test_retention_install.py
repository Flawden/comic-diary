import unittest
import contextlib
import json
import os
from pathlib import Path
import tempfile
from unittest.mock import patch
import retention_install as installer
from retention_install import deploy_patch, PRUNE, HOOK
from retention_policy import UnsafeFacts


class InstallerContractTests(unittest.TestCase):
    def test_exact_legacy_prune_is_replaced_once_and_deploy_lock_released(self):
        original = 'exec 9>"$LOCK_FILE"\n' + PRUNE + '\necho ACCEPTED\n'
        patched = deploy_patch(original)
        self.assertNotIn('docker image prune', patched)
        self.assertIn('flock -u 9', patched)
        self.assertIn('--scope production', patched)
        self.assertEqual(deploy_patch(patched), patched)
        self.assertTrue(patched.endswith('echo ACCEPTED\n'))

    def test_unknown_or_duplicate_prune_contract_refuses_patch(self):
        for original in ('echo other', 'exec 9>"$LOCK_FILE"\n' + PRUNE * 2):
            with self.assertRaises(UnsafeFacts):
                deploy_patch(original)


@unittest.skipUnless(hasattr(os, 'geteuid') and getattr(os, 'geteuid', lambda: -1)() == 0, 'Root in isolated Linux container')
class IsolatedInstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.state, self.lib, self.units = (self.root / name for name in ('state', 'lib', 'units'))
        for folder in (self.state, self.lib, self.units):
            folder.mkdir(mode=0o700)
        self.config, self.deploy = self.root / 'config.json', self.root / 'deploy'
        self.config.write_text(json.dumps({'managedBy': 'comic-diary-disk-guard-v1', 'autoPruneEnabled': True}))
        self.config.chmod(0o600)
        self.deploy.write_text('exec 9>"$LOCK_FILE"\n' + PRUNE)
        self.files = {}
        for target in (self.lib / 'guard.py', self.lib / 'new.py', self.units / 'comic-diary-disk-guard.service', self.units / 'comic-diary-disk-guard.timer'):
            source = self.root / ('source-' + target.name)
            source.write_text('# Managed by comic-diary-disk-guard-v1\nnew audited source\n')
            self.files[target] = source
            if target.name != 'new.py':
                target.write_text('# Managed by comic-diary-disk-guard-v1\nold source\n')
                target.chmod(0o600)
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        for key, value in {'STATE': self.state, 'LIB': self.lib, 'UNITS': self.units,
                           'CONFIG': self.config, 'DEPLOY': self.deploy,
                           'OLD': {str(self.lib / 'guard.py'): installer.sha(self.lib / 'guard.py'), str(self.deploy): installer.sha(self.deploy)},
                           'LOCKS': (str(self.root / 'artifact.lock'),)}.items():
            stack.enter_context(patch.object(installer, key, value))
        stack.enter_context(patch.object(installer, 'sources', return_value=self.files))
        self.host_control = stack.enter_context(patch.object(installer, 'run'))

    def tearDown(self):
        self.temp.cleanup()

    def test_controlled_install_starts_audit_only_and_explicit_rollback_restores_scripts(self):
        before = (self.lib / 'guard.py').read_bytes()
        bundle = installer.install(self.root)
        current = json.loads(self.config.read_text())
        self.assertFalse(current['autoPruneEnabled'])
        self.assertIsNone(current['destructiveApproval'])
        self.assertNotIn('docker image prune', self.deploy.read_text())
        self.assertEqual((self.lib / 'new.py').read_bytes(), self.files[self.lib / 'new.py'].read_bytes())
        installer.rollback(bundle)
        self.assertEqual((self.lib / 'guard.py').read_bytes(), before)
        self.assertFalse((self.lib / 'new.py').exists())
        self.assertFalse(json.loads(self.config.read_text())['autoPruneEnabled'])
        self.assertTrue(all('docker' not in call.args for call in self.host_control.call_args_list))

    def test_drift_prevents_install_and_later_edit_prevents_rollback(self):
        original = self.deploy.read_text()
        self.deploy.write_text('unexpected host change')
        with self.assertRaises(UnsafeFacts):
            installer.install(self.root)
        self.host_control.assert_not_called()
        self.deploy.write_text(original)
        bundle = installer.install(self.root)
        (self.lib / 'guard.py').write_text('later approved change')
        with self.assertRaises(UnsafeFacts):
            installer.rollback(bundle)
        self.assertEqual((self.lib / 'guard.py').read_text(), 'later approved change')
