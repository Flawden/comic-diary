"""Offline identity tests: no Docker/SSH, secrets, production access or network."""
import ast
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

if sys.platform == 'win32':
    sys.modules.setdefault('fcntl', types.SimpleNamespace())
spec = importlib.util.spec_from_file_location('stream_under_test', Path(__file__).with_name('stream.py'))
stream = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stream)


class ReleasePinTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'release.json'
        self.setting = patch.object(stream, 'STAGING_RELEASE', self.path)
        self.setting.start()
        self.addCleanup(self.setting.stop)
        self.addCleanup(self.temp.cleanup)

    def write(self, value):
        self.path.write_text(json.dumps(value), encoding='utf-8')

    def test_staging_uses_current_release_not_historical_constant(self):
        for token in ['a', 'b']:
            digest = 'sha256:' + token * 64
            self.write({'sha': token * 40, 'digest': digest})
            self.assertEqual(stream.app_image('staging'), digest)
            self.assertNotEqual(digest, stream.APP['staging'])

    def test_production_never_reads_staging_record(self):
        with patch.object(Path, 'open', side_effect=AssertionError('unexpected file access')):
            self.assertEqual(stream.app_image('production'), 'sha256:59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c')
        self.assertEqual(stream.PG, 'sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73')

    def test_missing_and_malformed_records_never_fall_back(self):
        with self.assertRaises(FileNotFoundError):
            stream.app_image('staging')
        self.path.write_text('broken', encoding='utf-8')
        with self.assertRaises(ValueError):
            stream.app_image('staging')
        self.path.write_bytes(b' ' * 4097)
        with self.assertRaisesRegex(ValueError, 'SIZE_LIMIT'):
            stream.app_image('staging')

    def test_invalid_identity_is_rejected(self):
        valid = {'sha': 'c' * 40, 'digest': 'sha256:' + 'd' * 64}
        for record in [None, [], {}, {**valid, 'sha': None}, {**valid, 'sha': 'x' * 40},
                       {**valid, 'digest': 1}, {**valid, 'digest': 'sha256:' + 'g' * 64},
                       {**valid, 'digest': 'ghcr.io/other/app:latest'}]:
            with self.subTest(record=record):
                self.write(record)
                with self.assertRaises(ValueError):
                    stream.app_image('staging')

    def test_other_kinds_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'FIXED_STREAM_KIND'):
            stream.app_image('other')

    @unittest.skipIf(sys.platform == 'win32', 'Linux symlink semantics')
    def test_symlink_record_is_rejected(self):
        real = self.path.with_name('real.json')
        real.write_text('{}')
        self.path.symlink_to(real)
        with self.assertRaisesRegex(ValueError, 'FILE_REQUIRED'):
            stream.app_image('staging')

    def test_wrong_running_image_fails_before_capture(self):
        self.write({'sha': 'a' * 40, 'digest': 'sha256:' + 'b' * 64})
        marker = self.path.with_name('authority.json')
        marker.write_text(json.dumps({'approved': True, 'kind': 'staging', 'hostMachineId': 'qa-host'}))
        inspected = [{'Id': name, 'Image': image, 'State': {'Running': True},
                      'Config': {'Labels': {'com.docker.compose.project': 'dracoteka-staging',
                                            'com.docker.compose.service': name}}}
                     for name, image in [('db', stream.PG), ('app', 'sha256:' + 'c' * 64)]]
        modules = {'restic_worker': types.SimpleNamespace(private_file=lambda _: marker),
                   'producer': types.SimpleNamespace(staging_container=lambda _, service, compose: service,
                                                    load_v1=lambda _: types.SimpleNamespace(Backup=lambda **kwargs: None))}
        original = Path.read_text
        def read(path, *args, **kwargs):
            return 'qa-host' if str(path).replace(chr(92), '/') == '/etc/machine-id' else original(path, *args, **kwargs)
        with patch.dict(sys.modules, modules), patch.object(stream.os, 'geteuid', return_value=0, create=True), \
             patch.object(stream.subprocess, 'check_output', return_value=json.dumps(inspected).encode()) as docker, \
             patch.object(Path, 'read_text', new=read):
            with self.assertRaisesRegex(ValueError, 'SOURCE_DRIFT'):
                stream.identity('staging')
            docker.assert_called_once_with(['docker', 'inspect', 'db', 'app'], timeout=30)

    def test_windows_notifier_preserves_utf8_bom(self):
        data = Path(__file__).with_name('windows').joinpath('Send-StagingPullEvent.ps1').read_bytes()
        self.assertTrue(data.startswith(b'\xef\xbb\xbf'))
        self.assertIn('Dracoteka staging PC — ', data.decode('utf-8-sig'))

    def test_inventory_keeps_historical_media_without_current_database_references(self):
        root = Path(self.temp.name) / 'media'
        rewards = root / 'rewards'
        rewards.mkdir(parents=True)
        (rewards / 'current.webp').write_bytes(b'current synthetic image')
        (rewards / 'historical-only.webp').write_bytes(b'previous synthetic image')
        # The producer inventories the whole volume, never only current DB media IDs.
        found = stream.inventory(root)
        self.assertIn('rewards/current.webp', found)
        self.assertIn('rewards/historical-only.webp', found)
        self.assertEqual(found['rewards/historical-only.webp'][3], len(b'previous synthetic image'))

    def test_capture_keeps_source_identity_and_mount_guards(self):
        source = Path(stream.__file__).read_text(encoding='utf-8')
        identity = ast.get_source_segment(source, next(n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == 'identity'))
        for text in ["info['Image'] == pin", "com.docker.compose.project", "com.docker.compose.service", "FIXED_MEDIA_VOLUME_REQUIRED", 'app_image(kind)']:
            self.assertIn(text, identity)
        self.assertIn("'application': app_image(kind)", source)
        self.assertIn("identity(kind) == (db, app, root)", source)


if __name__ == '__main__':
    unittest.main()
