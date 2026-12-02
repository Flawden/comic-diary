import copy
import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from release_receipt import prepare, accept, publish, manifest_identity, schema_fingerprint
from retention_policy import REPOSITORIES, UnsafeFacts

NOW = dt.datetime(2026, 12, 2, tzinfo=dt.timezone.utc)
MANIFEST = 'sha256:' + 'a' * 64
CONFIG = 'sha256:' + 'b' * 64
RAW = {'schemaVersion': 2, 'mediaType': 'application/vnd.oci.image.manifest.v1+json', 'config': {'digest': CONFIG}}


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / 'meta').mkdir()
        (self.root / 'meta/_journal.json').write_text(json.dumps({'entries': [{'idx': 0, 'tag': '0000_test'}]}))
        (self.root / '0000_test.sql').write_bytes(b'SELECT 1;\n')
        self.prepared = prepare(REPOSITORIES['staging'], 'a' * 40, MANIFEST, lambda _: json.dumps(RAW), self.root)

    def tearDown(self):
        self.temp.cleanup()

    def test_manifest_config_and_engine_id_are_not_conflated(self):
        self.assertEqual(self.prepared['registryManifestDigest'], MANIFEST)
        self.assertEqual(self.prepared['imageConfigDigest'], CONFIG)
        self.assertNotIn('localImageId', self.prepared)

    def test_index_platform_is_explicit_and_unambiguous(self):
        index = {'manifests': [{'platform': {'os': 'linux', 'architecture': 'amd64'}, 'digest': 'sha256:' + 'c' * 64}]}
        result = manifest_identity(index, MANIFEST, lambda _: json.dumps(RAW))
        self.assertEqual(result['platformManifestDigest'], 'sha256:' + 'c' * 64)
        index['manifests'] *= 2
        with self.assertRaises(UnsafeFacts):
            manifest_identity(index, MANIFEST, lambda _: json.dumps(RAW))

    def test_changed_migration_or_wrong_environment_cannot_be_accepted(self):
        with self.assertRaises(UnsafeFacts):
            accept(self.prepared, 'production', 'a' * 40, NOW, self.root)
        (self.root / '0000_test.sql').write_bytes(b'changed')
        with self.assertRaises(UnsafeFacts):
            accept(self.prepared, 'staging', 'a' * 40, NOW, self.root)

    def test_unknown_platform_and_wrong_source_fail_closed(self):
        invalid = copy.deepcopy(self.prepared)
        invalid['source'] = 'https://other.invalid'
        with self.assertRaises(UnsafeFacts):
            accept(invalid, 'staging', 'a' * 40, NOW, self.root)

    def test_public_receipt_uses_exact_sha_without_inactivating_promotion_record(self):
        receipt = accept(self.prepared, 'staging', 'a' * 40, NOW, self.root)
        calls = []
        def post(path, body):
            calls.append((path, body))
            return {'id': 42, 'sha': 'a' * 40}
        self.assertEqual(publish(receipt, 'synthetic-only', post), 42)
        self.assertEqual(calls[0][1]['ref'], 'a' * 40)
        self.assertFalse(calls[0][1]['auto_merge'])
        self.assertFalse(calls[1][1]['auto_inactive'])
        self.assertNotIn('synthetic-only', json.dumps(calls))

    def test_bad_publish_identity_does_not_record_success(self):
        calls = []
        def post(path, body):
            calls.append(path)
            return {'id': 42, 'sha': 'f' * 40}
        with self.assertRaises(UnsafeFacts):
            publish(accept(self.prepared, 'staging', 'a' * 40, NOW, self.root), 'synthetic-only', post)
        self.assertEqual(calls, ['deployments'])

    def test_ordered_schema_matches_json_hash_contract(self):
        import hashlib
        expected = hashlib.sha256(json.dumps([hashlib.sha256(b'SELECT 1;\n').hexdigest()], separators=(',', ':')).encode()).hexdigest()
        self.assertEqual(schema_fingerprint(self.root), expected)


class WorkflowPlacementTests(unittest.TestCase):
    @unittest.skipUnless((Path(__file__).resolve().parents[2] / '.github/workflows/ci.yml').is_file(), 'Workflow belongs to full repository checkout')
    def test_receipt_is_published_only_by_actual_deployment_jobs_not_promotion_probe(self):
        import re
        text = (Path(__file__).resolve().parents[2] / '.github/workflows/ci.yml').read_text(encoding='utf-8')
        matches = list(re.finditer(r'^  ([a-z0-9-]+):\s*$', text, re.M))
        jobs = {match[1]: text[match.end():matches[i + 1].start() if i + 1 < len(matches) else len(text)]
                for i, match in enumerate(matches)}
        self.assertNotIn('RETENTION_PREPARED_RECEIPT', jobs['staging-release-gate'])
        self.assertNotIn('needs.publish', jobs['staging-release-gate'])
        self.assertIn('promotion.py', jobs['staging-release-gate'])
        for job, environment in (('deploy-staging', 'staging'), ('deploy', 'production')):
            self.assertEqual(jobs[job].count('release_receipt.py accept --environment ' + environment), 1)
            self.assertIn('needs.publish.outputs.retention_receipt', jobs[job])
