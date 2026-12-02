import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from export_metadata import metadata
from retention_policy import UnsafeFacts, SOURCE
from test_retention_policy import receipt, NOW


class ExportTests(unittest.TestCase):
    def test_archive_config_identity_and_archive_sha_are_verified_independently(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'new.tar'
            config = json.dumps({'os': 'linux', 'architecture': 'amd64', 'config': {'Labels': {
                'org.opencontainers.image.revision': '1' * 40, 'org.opencontainers.image.source': SOURCE}}}).encode()
            with tarfile.open(path, 'w') as archive:
                for name, value in (('manifest.json', json.dumps([{'Config': 'config.json'}]).encode()), ('config.json', config)):
                    member = tarfile.TarInfo(name)
                    member.size = len(value)
                    archive.addfile(member, io.BytesIO(value))
            evidence = receipt(1)
            evidence['imageConfigDigest'] = 'sha256:' + hashlib.sha256(config).hexdigest()
            before = path.read_bytes()
            result = metadata(path, evidence, 'sha256:' + 'e' * 64, 'isolated rollback proof', NOW + dt.timedelta(days=30), NOW)
            self.assertTrue(result['keep'])
            self.assertEqual(result['archiveSha256'], hashlib.sha256(before).hexdigest())
            self.assertNotEqual(result['registryManifestDigest'], result['imageConfigDigest'])
            self.assertNotEqual(result['localEngineImageId'], result['imageConfigDigest'])
            self.assertEqual(path.read_bytes(), before)
            evidence['imageConfigDigest'] = 'sha256:' + 'f' * 64
            with self.assertRaises(UnsafeFacts):
                metadata(path, evidence, 'sha256:' + 'e' * 64, 'proof', NOW + dt.timedelta(days=30), NOW)
